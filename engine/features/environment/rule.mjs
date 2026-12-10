// The environment rule: whether a tool call reaches outside the environment's folder, and what to do then, as a
// plain function of the tool, its arguments, the folder, and the `outside` option. It knows the file tools'
// parameters; a tool it does not know is allowed, and left to the sandbox. plugin.mjs applies it.
import { homedir } from "node:os";
import { isAbsolute, relative, resolve, sep } from "node:path";

/** The values of the `outside` option. */
export const OUTSIDE = ["refuse", "ask", "allow-reads"];

/** Tools that only read, with the parameters that hold their paths. */
export const READ_TOOLS = { read: ["file_path"], read_image: ["file_path"], glob: ["path", "pattern"], grep: ["path"] };

/** Tools that write, with the parameters that hold their paths; `apply_patch` names its paths inside the patch. */
export const WRITE_TOOLS = { write: ["file_path"], edit: ["file_path"], apply_patch: [] };

/** The lines of a patch that name a file it changes. */
const PATCH_PATH = /^\*\*\* (?:Add File|Update File|Delete File|Move to): (.+)$/gm;

/** The characters that start a glob pattern's wildcard part. */
const GLOB_MAGIC = /[*?[{]/;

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
 * The paths a call names, as written.
 * @param {string} tool
 * @param {Record<string, unknown>} args
 * @returns {string[]}
 */
export function pathsOf(tool, args = {}) {
  if (tool === "apply_patch") return [...String(args.input ?? "").matchAll(PATCH_PATH)].map((match) => match[1].trim());
  const keys = READ_TOOLS[tool] ?? WRITE_TOOLS[tool] ?? [];
  const paths = [];
  for (const key of keys) {
    const value = args[key];
    if (typeof value !== "string" || !value) continue;
    if (key === "pattern") {
      // A pattern reaches outside only through an absolute or home prefix before its wildcards.
      if (!isAbsolute(value) && !value.startsWith("~")) continue;
      const fixed = value.split(/[\\/]/).findIndex((part) => GLOB_MAGIC.test(part));
      paths.push(fixed < 0 ? value : value.split(/[\\/]/).slice(0, fixed).join("/") || "/");
    } else {
      paths.push(value);
    }
  }
  return paths;
}

/**
 * What to do with a tool call.
 * @param {{ tool: string, args: Record<string, unknown>, folder: string, outside: string }} input
 * @returns {{ kind: "allow" } | { kind: "deny", reason: string } | { kind: "ask", reason: string }}
 */
export function decide({ tool, args, folder, outside }) {
  const writes = Object.hasOwn(WRITE_TOOLS, tool);
  if (!writes && !Object.hasOwn(READ_TOOLS, tool)) return { kind: "allow" };
  const away = pathsOf(tool, args).find((path) => !isInside(folder, resolvePath(path, folder)));
  if (away === undefined) return { kind: "allow" };
  const shown = resolvePath(away, folder);
  if (outside === "ask") return { kind: "ask", reason: askText(tool, shown, folder) };
  if (outside === "allow-reads") return writes ? { kind: "deny", reason: readOnlyText(tool, shown, folder) } : { kind: "allow" };
  return { kind: "deny", reason: refusalText(tool, shown, folder) };
}
