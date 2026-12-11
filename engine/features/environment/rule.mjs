// The environment rule: whether a tool call reaches outside the environment's folder, and what to do then, as a
// plain function of the call, the tool's declaration (which arguments name paths and addresses, and whether it only
// reads: definition/arguments.mjs), the folder, and the `outside` option. A path is compared after its links are
// resolved, with a function the caller gives. A tool that declares no path or address is allowed, and left to the
// sandbox. plugin.mjs applies it.
import { homedir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { pathsOfCall } from "../../definition/arguments.mjs";

/** The values of the `outside` option. */
export const OUTSIDE = ["refuse", "ask", "allow-reads"];

/** The permission an approval to reach outside the folder is asked and saved under, as Kilo Code names it. */
export const EXTERNAL_DIRECTORY = "external_directory";

/**
 * Sent to the model when a call is refused: the tool, the path, and the folder it may use.
 * @param {string} tool
 * @param {string} path
 * @param {string} folder
 * @returns {string}
 */
export function refusalText(tool, path, folder) {
  return `${tool} was refused: ${path} is outside this agent's folder, ${folder}. Use a path inside ${folder}.`;
}

/**
 * Sent to the model when a write is refused under `allow-reads`.
 * @param {string} tool
 * @param {string} path
 * @param {string} folder
 * @returns {string}
 */
export function readOnlyText(tool, path, folder) {
  return `${tool} was refused: ${path} is outside this agent's folder, ${folder}, where it may read but not write. Write inside ${folder}.`;
}

/**
 * Shown to the person asked to approve a call outside the folder.
 * @param {string} tool
 * @param {string} path
 * @param {string} folder
 * @returns {string}
 */
export function askText(tool, path, folder) {
  return `${tool} wants to reach ${path}, outside the folder ${folder}.`;
}

/**
 * A path as the tools resolve it: `~` is the home folder, a relative path is inside the folder.
 * @param {string} path
 * @param {string} folder
 * @returns {string}
 */
export function resolvePath(path, folder) {
  if (path === "~") return homedir();
  if (path.startsWith("~/")) return resolve(homedir(), path.slice(2));
  return isAbsolute(path) ? resolve(path) : resolve(folder, path);
}

/**
 * Whether a resolved path is the folder or inside it.
 * @param {string} folder
 * @param {string} path
 * @returns {boolean}
 */
export function isInside(folder, path) {
  const rel = relative(resolve(folder), path);
  return rel === "" || (!rel.startsWith(`..${sep}`) && rel !== ".." && !isAbsolute(rel));
}

/**
 * The paths a call names, as written: its declared path arguments. Addresses are not read: a tool that takes a
 * `file:` address (none of the library's does) declares it as a path.
 * @param {{ paths?: unknown[] } | undefined} declaration
 * @param {Record<string, unknown>} args
 * @returns {string[]}
 */
export function pathsOf(declaration, args = {}) {
  return pathsOfCall(declaration, args);
}

/**
 * The folder pattern an approval to reach a path is asked and saved for, as Kilo Code's external-directory check
 * writes it: the path's folder followed by `/*`.
 * @param {string} path  resolved
 * @param {boolean} [isFolder]  the path is a folder itself
 * @returns {string}
 */
export function folderPattern(path, isFolder = false) {
  return join(isFolder ? path : dirname(path), "*").replaceAll("\\", "/");
}

/**
 * What to do with a tool call.
 * @param {object} input
 * @param {string} input.tool
 * @param {Record<string, unknown>} input.args
 * @param {{ paths?: unknown[], urls?: string[], readOnly?: boolean } | undefined} input.declaration  the tool's declaration
 * @param {string} input.folder  the environment's real path
 * @param {string} input.outside
 * @param {(path: string) => string} [input.real]  resolves a path's links; as written by default
 * @returns {{ kind: "allow" } | { kind: "deny", reason: string } | { kind: "ask", reason: string, path: string }}  `path` is the real one
 */
export function decide({ tool, args, declaration, folder, outside, real = (path) => path }) {
  // Decided on the real path; the texts name the path as the call wrote it, resolved against the folder.
  const found = pathsOf(declaration, args)
    .map((path) => ({ written: resolvePath(path, folder), real: real(resolvePath(path, folder)) }))
    .find((path) => !isInside(folder, path.real));
  if (found === undefined) return { kind: "allow" };
  const away = found.written;
  if (outside === "ask") return { kind: "ask", reason: askText(tool, away, folder), path: found.real };
  if (outside === "allow-reads") return declaration?.readOnly ? { kind: "allow" } : { kind: "deny", reason: readOnlyText(tool, away, folder) };
  return { kind: "deny", reason: refusalText(tool, away, folder) };
}
