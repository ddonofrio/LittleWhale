// Skills fetched from addresses (`remoteSkillSources`): each source serves an `index.json` listing its skills and
// their files, which the engine downloads once into its home, where the cached folder is one more skill root. The
// plan is a plain function of the index; `pullSource` does the network and file work. A source that cannot be
// fetched adds no skill and is reported.
//
// Ported from Kilo Code, packages/opencode/src/skill/discovery.ts (`pull`: the index format, a skill entry must
// list SKILL.md, file addresses pinned to the index's origin, writes confined to the cache) and
// kilocode/skill/discovery-validate.ts, commit 7c44bcc, MIT. Kilo Code keeps a file already cached; so does this.
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join, relative, isAbsolute } from "node:path";
import { normalizeSkillName } from "./discovery.mjs";
import { normalizeResource } from "./loading.mjs";

/** The folder of the engine's home remote skills are cached in. */
export const CACHE_FOLDER = "skills-cache";

/**
 * The folder one source's skills are cached in: a hash of its address, so a compile names it without fetching.
 * @param {string} home  the engine's home
 * @param {string} url
 * @returns {string}
 */
export function cacheFolderOf(home, url) {
  return join(home, CACHE_FOLDER, createHash("sha256").update(String(url)).digest("hex").slice(0, 16));
}

/**
 * Whether a child path is inside a parent folder, and not the folder itself.
 * @param {string} parent
 * @param {string} child
 * @returns {boolean}
 */
function contained(parent, child) {
  const rel = relative(parent, child);
  return rel !== "" && !rel.startsWith("..") && !isAbsolute(rel);
}

/**
 * What to download from a source's index: per skill, its folder in the cache and each file's address, or why the
 * skill is skipped. Kilo Code's `plan`.
 * @param {unknown} index  the parsed `index.json`
 * @param {string} url  the source's address
 * @param {string} cache  the source's cache folder
 * @returns {{ skills: { name: string, root: string, files: { url: string, rel: string }[] }[], skipped: { name: string, reason: string }[] }}
 */
export function planDownloads(index, url, cache) {
  const source = new URL(url.endsWith("/") ? url : `${url}/`);
  const skills = [];
  const skipped = [];
  for (const entry of Array.isArray(index?.skills) ? index.skills : []) {
    const name = String(entry?.name ?? "");
    const files = Array.isArray(entry?.files) ? entry.files.map(String) : [];
    const skip = (reason) => skipped.push({ name, reason });
    if (!files.includes("SKILL.md")) {
      skip("skill entry missing SKILL.md");
      continue;
    }
    if (!normalizeSkillName(name).ok) {
      skip("skipping skill with unsafe name");
      continue;
    }
    const root = join(cache, name);
    const skillUrl = new URL(`${encodeURIComponent(name)}/`, source);
    const planned = [];
    let reason = null;
    for (const file of files) {
      if (!normalizeResource(file).ok) {
        reason = "skipping skill with unsafe file path";
        break;
      }
      let resource;
      try {
        resource = new URL(file, skillUrl);
      } catch {
        reason = "skipping skill with unsafe file path";
        break;
      }
      if (resource.origin !== source.origin) {
        reason = "skipping skill with cross-origin file";
        break;
      }
      if (!contained(root, join(root, file))) {
        reason = "skipping skill with unsafe file path";
        break;
      }
      planned.push({ url: resource.href, rel: file });
    }
    if (reason) skip(reason);
    else skills.push({ name, root, files: planned });
  }
  return { skills, skipped };
}

/**
 * The sentence a client is told when a source could not be fetched.
 * @param {string} url
 * @param {string} reason
 * @returns {string}
 */
export function sourceFailedText(url, reason) {
  return `The skills at ${url} could not be fetched: ${reason}`;
}

/**
 * Fetch a source's index and download what it lists into the cache; a file already there is kept.
 * @param {string} url
 * @param {string} cache
 * @param {{ fetch?: typeof fetch, signal?: AbortSignal }} [options]
 * @returns {Promise<{ skills: string[], problems: string[] }>}  the skills downloaded, and sentences for the client
 */
export async function pullSource(url, cache, { fetch: get = fetch, signal } = {}) {
  const problems = [];
  let index;
  try {
    const response = await get(new URL("index.json", url.endsWith("/") ? url : `${url}/`).href, { headers: { accept: "application/json" }, signal });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    index = await response.json();
  } catch (error) {
    return { skills: [], problems: [sourceFailedText(url, error?.message ?? String(error))] };
  }
  const { skills, skipped } = planDownloads(index, url, cache);
  for (const item of skipped) problems.push(sourceFailedText(url, `${item.reason} (${item.name})`));
  const done = [];
  for (const skill of skills) {
    let ok = true;
    for (const file of skill.files) {
      const to = join(skill.root, ...file.rel.split("/"));
      if (existsSync(to)) continue;
      try {
        const response = await get(file.url, { signal });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        await mkdir(dirname(to), { recursive: true });
        await writeFile(to, Buffer.from(await response.arrayBuffer()));
      } catch (error) {
        ok = false;
        problems.push(sourceFailedText(url, `${file.url}: ${error?.message ?? error}`));
      }
    }
    if (ok) done.push(skill.name);
  }
  return { skills: done, problems };
}
