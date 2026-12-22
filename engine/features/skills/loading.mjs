// Loading a skill for an agent: a page of its SKILL.md or of another file in its folder, the list of its files
// when the agent names one that is not there, the block a whole skill is shown in, and the copy of a skill's
// files into the environment, where the agent's own tools can reach its scripts. The texts are plain functions;
// the file reads are the small functions at the end, which the skill tool (engine/tools/skills) and plugin.mjs
// call.
//
// The resource rules, the page, and the not-found listing are ported from Unsloth Studio,
// studio/backend/core/inference/skills.py (`_normalize_resource_path`, `_list_skill_files`, `read_skill_resource`),
// commit 2453070, AGPL-3.0, with `read_skill` named `skill`. The `<skill_content>` block is DeepSeek Harness's
// (packages/skill/skill/src/index.ts `renderSkillContent`, MIT).
import { copyFileSync, lstatSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { makeOwnFolder } from "../../own-folder.mjs";
import { splitSkillMarkdown } from "./discovery.mjs";

/** The largest skill file read, in bytes. Unsloth Studio's `MAX_SKILL_FILE_BYTES`. */
export const MAX_SKILL_FILE_BYTES = 2 * 1024 * 1024;

/** The longest resource path, in bytes. Unsloth Studio's `MAX_SKILL_RESOURCE_PATH_BYTES`. */
export const MAX_RESOURCE_PATH_BYTES = 400;

/** The most files a skill copied into the environment may hold. Unsloth Studio's `MAX_SKILL_ARCHIVE_FILES`. */
export const MAX_COPIED_FILES = 200;

/** The most bytes a skill copied into the environment may hold. Unsloth Studio's `MAX_SKILL_ARCHIVE_BYTES`. */
export const MAX_COPIED_BYTES = 20 * 1024 * 1024;

/** The folder, inside the environment, skills are copied to. */
export const COPY_FOLDER = ".littlewhale/skills";

/** The files a not-found listing names at most, and its characters. Unsloth Studio's `_list_skill_files`. */
export const LISTING = { files: 20, chars: 1000 };

/** The error texts of the skill tool. From Unsloth Studio's skills.py. */
export const LOAD_ERRORS = {
  outside: "Skill resource path must stay inside the skill directory.",
  tooLong: "Skill resource path is too long.",
  offset: "Skill resource offset must be a non-negative integer.",
  pastEnd: "Skill resource offset is past the end of the file.",
  notText: "Skill resources must be UTF-8 text.",
  binary: "Skill resources must be UTF-8 text, not binary data.",
  tooLarge: "Skill resource exceeds the 2 MB limit.",
  noFolder: "This skill is a single file and has no other resources.",
};

/**
 * The sentence for a skill the tool does not know. From Unsloth Studio's `_selected_skill`.
 * @param {string} name
 * @returns {string}
 */
export function unknownSkillText(name) {
  return `Skill '${name}' was not found.`;
}

/**
 * A resource path checked: relative, inside the skill's folder, no `.` or `..` part, no character Windows refuses.
 * Unsloth Studio's `_normalize_resource_path`; an empty one is SKILL.md.
 * @param {unknown} resource
 * @returns {{ ok: true, path: string } | { ok: false, error: string }}
 */
export function normalizeResource(resource) {
  if (resource === undefined || resource === null) return { ok: true, path: "SKILL.md" };
  if (typeof resource !== "string") return { ok: false, error: LOAD_ERRORS.outside };
  const normalized = resource.replaceAll("\\", "/").trim() || "SKILL.md";
  const parts = normalized.split("/");
  const bad = (part) => !part || part === "." || part === ".." || part !== part.replace(/[ .]+$/, "") || /[<>:"|?*\u0000-\u001f]/.test(part);
  if (normalized.startsWith("/") || /^[A-Za-z]:/.test(normalized) || parts.some(bad)) return { ok: false, error: LOAD_ERRORS.outside };
  if (Buffer.byteLength(normalized, "utf8") > MAX_RESOURCE_PATH_BYTES || parts.some((part) => Buffer.byteLength(part, "utf8") > 255)) return { ok: false, error: LOAD_ERRORS.tooLong };
  return { ok: true, path: normalized };
}

/**
 * The sentence for a resource the skill's folder does not hold, with the files it does. Unsloth Studio's.
 * @param {string} path
 * @param {string[]} files
 * @returns {string}
 */
export function resourceNotFoundText(path, files) {
  const listing = files.length ? ` Files in this skill: ${files.join(", ")}.` : "";
  return `Skill resource '${path}' was not found in the skill's folder. Chat attachments are not skill resources.${listing}`;
}

/**
 * A page of a text. Unsloth Studio's `read_skill_resource` result, with its continuation naming the skill tool.
 * @param {{ name: string, resource: string, text: string, offset: number, pageChars: number | null }} input
 * @returns {{ ok: true, text: string, end: number } | { ok: false, error: string }}
 */
export function pageOf({ name, resource, text, offset, pageChars }) {
  if (!Number.isInteger(offset) || offset < 0) return { ok: false, error: LOAD_ERRORS.offset };
  if (offset > text.length) return { ok: false, error: LOAD_ERRORS.pastEnd };
  const end = pageChars === null ? text.length : Math.min(offset + pageChars, text.length);
  let out = `Skill: ${name}\nResource: ${resource}\nCharacters: ${offset}-${end} of ${text.length}\n\n${text.slice(offset, end)}`;
  if (end < text.length) out += `\n\n${continuationText(name, resource, end)}`;
  return { ok: true, text: out, end };
}

/**
 * The sentence after a page that does not end the text. Unsloth Studio's, with `read_skill` named `skill`.
 * @param {string} name
 * @param {string} resource
 * @param {number} end
 * @returns {string}
 */
export function continuationText(name, resource, end) {
  return `Resource continues. Call skill again with name="${name}", resource="${resource}", offset=${end}.`;
}

/**
 * A whole skill as DeepSeek Harness shows it: the `<skill_content>` block, with the folder relative paths resolve
 * against. `body` may be the first page of a longer one; the continuation then follows the block.
 * @param {{ name: string, base: string | null, body: string, continuation?: string }} input
 * @returns {string}
 */
export function skillContentText({ name, base, body, continuation }) {
  const resources = base
    ? [`Base directory for this skill: ${base}`, "Resolve relative paths mentioned by this skill against the base directory before using them. Load referenced resources only as needed."]
    : ["Resources for this skill are managed by provider \"littlewhale\".", "Load referenced resources only as needed."];
  const block = [`<skill_content name="${name}">`, "<skill_resources>", ...resources, "</skill_resources>", "", "<skill_instructions>", body, "</skill_instructions>", "</skill_content>"].join("\n");
  return continuation ? `${block}\n\n${continuation}` : block;
}

/**
 * The instructions of a SKILL.md: its body, front matter and the blank lines around it removed.
 * @param {string} text
 * @returns {string}
 */
export function bodyOf(text) {
  const split = splitSkillMarkdown(text);
  return (split.ok ? split.body : text).replace(/^\s*\n/, "").replace(/\s+$/, "");
}

/**
 * The files of a skill's folder, breadth first and sorted, links and hidden entries skipped, at most `limit` and
 * `chars` long in all; "..." ends a listing that was cut. Unsloth Studio's `_list_skill_files`.
 * @param {string} folder
 * @param {{ files?: number, chars?: number }} [limits]
 * @returns {string[]}
 */
export function listSkillFiles(folder, { files: limit = LISTING.files, chars = LISTING.chars } = {}) {
  const found = [];
  const pending = [""];
  while (pending.length) {
    const prefix = pending.shift();
    let names;
    try {
      names = readdirSync(join(folder, prefix)).sort();
    } catch {
      continue;
    }
    for (const name of names) {
      if (name.startsWith(".")) continue;
      const rel = prefix ? `${prefix}/${name}` : name;
      let stat;
      try {
        stat = lstatSync(join(folder, rel));
      } catch {
        continue;
      }
      if (stat.isSymbolicLink()) continue;
      if (stat.isDirectory()) {
        pending.push(rel);
        continue;
      }
      if (!stat.isFile() || !normalizeResource(rel).ok) continue;
      if (found.length === limit || found.reduce((sum, item) => sum + item.length, 0) + rel.length > chars) return [...found, "..."];
      found.push(rel);
    }
  }
  return found;
}

/**
 * The text of one file of a skill's folder, or why it cannot be read.
 * @param {string} folder
 * @param {string} path  normalized
 * @returns {{ ok: true, text: string } | { ok: false, error: string }}
 */
export function readResource(folder, path) {
  const file = join(folder, ...path.split("/"));
  let current = folder;
  try {
    for (const part of path.split("/")) {
      current = join(current, part);
      if (lstatSync(current).isSymbolicLink()) return { ok: false, error: LOAD_ERRORS.outside };
    }
    if (!statSync(file).isFile()) throw Object.assign(new Error("not a file"), { code: "ENOENT" });
  } catch {
    return { ok: false, error: resourceNotFoundText(path, listSkillFiles(folder)) };
  }
  if (statSync(file).size > MAX_SKILL_FILE_BYTES) return { ok: false, error: LOAD_ERRORS.tooLarge };
  const bytes = readFileSync(file);
  let text;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return { ok: false, error: LOAD_ERRORS.notText };
  }
  if (text.includes("\u0000")) return { ok: false, error: LOAD_ERRORS.binary };
  return { ok: true, text };
}

/**
 * What the skill tool returns for a call: the first page of the skill's instructions in the `<skill_content>`
 * block (its files copied into the environment first, when they are outside it), a later page of them, or a page
 * of another file of its folder.
 * @param {object} input
 * @param {{ name: string, text: string, folder: string | null }} input.skill
 * @param {unknown} [input.resource]  SKILL.md when left out
 * @param {unknown} [input.offset]  0 when left out
 * @param {number | null} input.pageChars  null for no limit
 * @param {string} input.environment
 * @returns {{ ok: true, text: string } | { ok: false, error: string }}
 */
export function loadSkill({ skill, resource, offset = 0, pageChars, environment }) {
  const path = normalizeResource(resource);
  if (!path.ok) return path;
  const at = offset ?? 0;
  if (!Number.isInteger(at) || at < 0) return { ok: false, error: LOAD_ERRORS.offset };
  if (path.path === "SKILL.md") {
    const body = bodyOf(skill.text);
    if (at > 0) return pageOf({ name: skill.name, resource: "SKILL.md", text: body, offset: at, pageChars });
    const end = pageChars === null ? body.length : Math.min(pageChars, body.length);
    const continuation = end < body.length ? continuationText(skill.name, "SKILL.md", end) : undefined;
    return { ok: true, text: skillContentText({ name: skill.name, base: baseFolderFor(skill, environment), body: body.slice(0, end), continuation }) };
  }
  if (!skill.folder) return { ok: false, error: LOAD_ERRORS.noFolder };
  const read = readResource(skill.folder, path.path);
  if (!read.ok) return read;
  return pageOf({ name: skill.name, resource: path.path, text: read.text, offset: at, pageChars });
}

/**
 * Whether a path is the folder or inside it.
 * @param {string} folder
 * @param {string} path
 * @returns {boolean}
 */
export function isInside(folder, path) {
  const rel = relative(folder, path);
  return rel === "" || (!rel.startsWith(`..${sep}`) && rel !== ".." && !rel.startsWith(sep) && !/^[A-Za-z]:/.test(rel));
}

/**
 * The files of a skill's folder other than SKILL.md, with their sizes, for copying.
 * @param {string} folder
 * @returns {{ rel: string, size: number }[] | null}  null when the folder holds more than may be copied
 */
export function copyPlan(folder) {
  const out = [];
  let bytes = 0;
  const pending = [""];
  while (pending.length) {
    const prefix = pending.shift();
    let names;
    try {
      names = readdirSync(join(folder, prefix)).sort();
    } catch {
      continue;
    }
    for (const name of names) {
      if (name.startsWith(".")) continue;
      const rel = prefix ? `${prefix}/${name}` : name;
      const stat = lstatSync(join(folder, rel));
      if (stat.isSymbolicLink()) continue;
      if (stat.isDirectory()) pending.push(rel);
      else if (stat.isFile() && rel !== "SKILL.md") {
        out.push({ rel, size: stat.size });
        bytes += stat.size;
        if (out.length > MAX_COPIED_FILES || bytes > MAX_COPIED_BYTES) return null;
      }
    }
  }
  return out;
}

/**
 * The folder an agent reads a skill's files from: the skill's own folder when it is inside the environment;
 * otherwise a copy of its files in `<environment>/.littlewhale/skills/<name>`, made now (the engine reads the
 * skill; the agent reads the copy). Null for a flat skill, or one with no other file, or too many to copy.
 * @param {{ name: string, folder: string | null }} skill
 * @param {string} environment
 * @returns {string | null}
 */
export function baseFolderFor(skill, environment) {
  if (!skill.folder) return null;
  if (isInside(environment, skill.folder)) return skill.folder;
  const plan = copyPlan(skill.folder);
  if (!plan || !plan.length) return null;
  const target = join(environment, ...COPY_FOLDER.split("/"), skill.name);
  for (const { rel } of plan) {
    const parts = rel.split("/");
    const folder = makeOwnFolder(environment, [COPY_FOLDER, skill.name, ...parts.slice(0, -1)].join("/"));
    copyFileSync(join(skill.folder, ...parts), join(folder, parts.at(-1)));
  }
  return target;
}
