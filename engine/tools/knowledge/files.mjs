// Which files of the environment the knowledge index holds: every text file under the folder, up to a count and a
// size, outside version-control and dependency folders, the engine's own `.littlewhale` folder, and what the
// folder's top `.gitignore` names. Each file is listed with its size and modification time, which tell the index
// when to read it again. `scanFolder` reads the disk; the rules it applies are plain functions.
//
// The limits follow Kilo Code (MIT, commit 7c44bcc), packages/kilo-indexing/src/indexing/constants/index.ts (files of
// at most 1 MB) and Unsloth Studio (AGPL-3.0, commit 2453070), studio/backend/core/rag/config.py (at most 10,000
// files a folder) and studio/backend/core/rag/parsers.py (a NUL byte marks a binary file).
import { readdir, readFile, stat } from "node:fs/promises";
import { basename, isAbsolute, join, matchesGlob, normalize, relative, resolve, sep } from "node:path";

/** The most files of a folder the index holds (Unsloth Studio `RAG_FOLDER_MAX_FILES`). */
export const MAX_FILES = 10_000;

/** The largest file the index reads, in bytes (Kilo Code's `MAX_FILE_SIZE_BYTES`). */
export const MAX_FILE_BYTES = 1024 * 1024;

/** How much of a file is looked at for a NUL byte, which marks it binary. */
export const BINARY_PROBE_BYTES = 8192;

/** Folders never indexed: version control, dependencies, and the engine's own files in the environment. */
export const SKIPPED_FOLDERS = new Set([".git", ".hg", ".svn", "node_modules", ".littlewhale", "__pycache__", ".venv", "venv"]);

/**
 * The patterns of a `.gitignore`: each non-empty line that is not a comment or a negation, as `{ glob, anchored,
 * folder }`. A pattern with a slash before its end is anchored to the folder; one ending in a slash names folders.
 * @param {string} text
 * @returns {{ glob: string, anchored: boolean, folder: boolean }[]}
 */
export function ignorePatterns(text) {
  const out = [];
  for (const line of String(text ?? "").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#") || trimmed.startsWith("!")) continue;
    const folder = trimmed.endsWith("/");
    const body = trimmed.replace(/\/+$/, "");
    const anchored = body.includes("/");
    out.push({ glob: body.replace(/^\//, ""), anchored, folder });
  }
  return out;
}

/**
 * Whether a path of the folder is ignored by its patterns.
 * @param {string} path  relative to the folder, with forward slashes
 * @param {boolean} isFolder
 * @param {{ glob: string, anchored: boolean, folder: boolean }[]} patterns
 * @returns {boolean}
 */
export function ignored(path, isFolder, patterns) {
  return patterns.some((pattern) => {
    if (pattern.folder && !isFolder) return false;
    try {
      return pattern.anchored ? matchesGlob(path, pattern.glob) : matchesGlob(basename(path), pattern.glob);
    } catch {
      return false;
    }
  });
}

/**
 * Whether the start of a file holds a NUL byte, which marks it binary.
 * @param {Uint8Array} bytes
 * @returns {boolean}
 */
export function isBinary(bytes) {
  const end = Math.min(bytes.length, BINARY_PROBE_BYTES);
  for (let index = 0; index < end; index += 1) if (bytes[index] === 0) return true;
  return false;
}

/**
 * The files of a folder the index holds, by path relative to it with forward slashes, in a stable order.
 * @param {string} folder
 * @param {{ maxFiles?: number, maxBytes?: number }} [limits]
 * @returns {Promise<{ path: string, size: number, mtime: number }[]>}
 */
export async function scanFolder(folder, { maxFiles = MAX_FILES, maxBytes = MAX_FILE_BYTES } = {}) {
  const patterns = ignorePatterns(await readFile(join(folder, ".gitignore"), "utf8").catch(() => ""));
  const out = [];
  const walk = async (dir) => {
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const entry of entries) {
      if (out.length >= maxFiles) return;
      const full = join(dir, entry.name);
      const path = relative(folder, full).split(sep).join("/");
      if (entry.isDirectory()) {
        if (SKIPPED_FOLDERS.has(entry.name) || ignored(path, true, patterns)) continue;
        await walk(full);
      } else if (entry.isFile()) {
        if (ignored(path, false, patterns)) continue;
        const info = await stat(full).catch(() => null);
        if (!info || info.size > maxBytes) continue;
        out.push({ path, size: info.size, mtime: info.mtimeMs });
      }
    }
  };
  await walk(folder);
  return out;
}

/**
 * The text of a file of the folder, or null when it is binary or cannot be read.
 * @param {string} folder
 * @param {string} path  relative
 * @returns {Promise<string | null>}
 */
export async function readText(folder, path) {
  try {
    const bytes = await readFile(join(folder, path));
    return isBinary(bytes) ? null : bytes.toString("utf8");
  } catch {
    return null;
  }
}

/**
 * The folder a search is limited to, relative to the environment with forward slashes: empty for the whole folder,
 * or null when the path reaches outside it.
 * @param {string} folder  the environment
 * @param {string | undefined} path  relative to it, or absolute inside it
 * @returns {string | null}
 */
export function searchPrefix(folder, path) {
  const given = String(path ?? "").trim();
  if (!given || given === "." || given === "./") return "";
  const full = isAbsolute(given) ? normalize(given) : resolve(folder, given);
  const inside = relative(folder, full);
  if (inside === "") return "";
  if (inside.startsWith("..") || isAbsolute(inside)) return null;
  return inside.split(sep).join("/");
}
