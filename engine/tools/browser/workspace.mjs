// The environment's files as the agent's browser opens them: which file a navigate target names, whether it is
// inside the environment and small enough, and its bytes and type when the browser asks for it. Paths are checked
// by their real path, so a link out of the folder is refused. It also writes the file a screenshot is kept in.
//
// Ported from Unsloth Studio (AGPL-3.0, commit 2453070ae4802f4e14ecffd10e593c613a1f70f8):
// studio/backend/core/inference/browser_agent.py (`_workspace_file_request`, `_read_inside`,
// `_MAX_WORKSPACE_FILE_BYTES`), its texts naming the environment's folder where Studio names its sandbox's.
import { randomUUID } from "node:crypto";
import { closeSync, fstatSync, openSync, readSync, realpathSync, statSync } from "node:fs";
import { lstat, mkdir, rename, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, extname, isAbsolute, join, relative, sep } from "node:path";
import { BrowserArgumentError } from "./request.mjs";

/** The largest file the browser opens from the environment (`_MAX_WORKSPACE_FILE_BYTES`). */
export const MAX_WORKSPACE_FILE_BYTES = 2 * 1024 * 1024;

/** The types the browser is told files have, by extension; anything else is text/plain (`mimetypes.guess_type`). */
const TYPES = {
  ".html": "text/html", ".htm": "text/html", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg",
  ".gif": "image/gif", ".webp": "image/webp", ".pdf": "application/pdf", ".txt": "text/plain", ".json": "application/json", ".csv": "text/csv",
  ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".xml": "application/xml", ".md": "text/markdown",
};

/**
 * The headers every answer under the workspace's origin carries. A page opened from a file may fetch over http and
 * https, which the browser's route holds to the addresses it may open, the website access policy included; it opens
 * no WebSocket, which that route does not see (`http:` and `https:` do not match `ws:` and `wss:`). The policy binds
 * the page's frames and the workers it starts from a blob or from a file, and a page cannot loosen it.
 */
export const FILE_HEADERS = Object.freeze({ "content-security-policy": "connect-src http: https: blob: data:" });

/**
 * The type a file is served with.
 * @param {string} name
 * @returns {string}
 */
export function contentTypeOf(name) {
  return TYPES[extname(name).toLowerCase()] ?? "text/plain";
}

/**
 * Whether a path is the folder or inside it.
 * @param {string} folder
 * @param {string} path
 * @returns {boolean}
 */
export function inside(folder, path) {
  const rel = relative(folder, path);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

/**
 * The file of the environment a navigate target names, as the path the browser shows it under, or a
 * BrowserArgumentError telling the model what to do instead (`_workspace_file_request`).
 * @param {string} environment  the environment's real path
 * @param {string} path
 * @returns {{ shown: string, full: string }}
 */
export function workspaceFile(environment, path) {
  const expanded = path.startsWith("~") ? join(homedir(), path.slice(1)) : path;
  const joined = isAbsolute(expanded) ? expanded : join(environment, expanded);
  let full;
  try {
    full = realpathSync(joined);
  } catch {
    full = joined;
  }
  if (!inside(environment, full)) {
    throw new BrowserArgumentError(`${path} is outside the workspace, and the browser opens only files in it (${environment}, the environment's folder). Write or copy the file there first, then open it by its name, or give a full http(s) address.`);
  }
  // Forward slashes on every OS: the browser's address uses them.
  const shown = relative(environment, full).split(sep).join("/");
  let info;
  try {
    info = statSync(full);
  } catch {
    info = null;
  }
  if (!info?.isFile()) throw new BrowserArgumentError(`there is no file ${shown} in the workspace (${environment}). Write it there first, then open it by that name.`);
  if (info.size > MAX_WORKSPACE_FILE_BYTES) throw new BrowserArgumentError(`${shown} is over ${MAX_WORKSPACE_FILE_BYTES / (1024 * 1024)} MB, the most the browser opens from the workspace.`);
  return { shown, full };
}

/**
 * The bytes of a file of the environment the browser asked for, or null when it is not a regular file inside the
 * environment or is too large (`_read_inside`).
 * @param {string} environment  the environment's real path
 * @param {string} relativePath  the path under the environment, with forward slashes
 * @returns {{ data: Buffer, type: string } | null}
 */
export function readWorkspaceFile(environment, relativePath) {
  let full;
  try {
    full = realpathSync(join(environment, ...relativePath.split("/").filter(Boolean)));
  } catch {
    return null;
  }
  if (!inside(environment, full) || full === environment) return null;
  let handle;
  try {
    handle = openSync(full, "r");
    const info = fstatSync(handle);
    if (!info.isFile() || info.size > MAX_WORKSPACE_FILE_BYTES) return null;
    const data = Buffer.alloc(info.size);
    let read = 0;
    while (read < info.size) {
      const count = readSync(handle, data, read, info.size - read, read);
      if (count === 0) break;
      read += count;
    }
    return { data: data.subarray(0, read), type: contentTypeOf(basename(full)) };
  } catch {
    return null;
  } finally {
    if (handle !== undefined) closeSync(handle);
  }
}

/**
 * Write a picture to a file, its folders made as needed, whole or not at all: it is written beside its place and moved
 * there, which also replaces a link instead of following it. LittleWhale's own.
 * @param {string} full  absolute, a place the caller may write
 * @param {Uint8Array} bytes
 * @returns {Promise<{ replaced: boolean }>}  whether something was there before
 */
export async function keepPicture(full, bytes) {
  await mkdir(dirname(full), { recursive: true });
  const replaced = await lstat(full).then(() => true, () => false);
  const written = join(dirname(full), `.${randomUUID()}.png`);
  try {
    await writeFile(written, bytes);
    await rename(written, full);
  } finally {
    await rm(written, { force: true });
  }
  return { replaced };
}
