// The rule for a `glob` listing and LittleWhale's own folder, as plain functions. What LittleWhale keeps inside the
// folder being searched, a `.littlewhale` folder at any depth below it (a home and a temp for the processes the agent
// starts, its own records), is not the project's: a listing is the one the call would give if that folder were not
// there. The folders above the search do not count: they are where the agent's folder itself is kept, and LittleWhale's
// home is a `.littlewhale` folder too. It runs no process and renders no text: plugin.mjs hands the listing without
// those paths back to the tool, whose own output contract orders, caps and words it.
import { isAbsolute } from "node:path";
import { ENGINE_FOLDER } from "../pull-requests/operations.mjs";

/** The separators a listed path may use. */
const SEPARATORS = /[\\/]/;

/**
 * The part of a path below the search's root that `glob` listed it under. A path listed relative to the working
 * directory is taken whole, the root's own folders included. A path listed absolute (outside the working directory,
 * where the root is absolute too) loses the root; one that does not start with the root gives undefined.
 * @param {string} path
 * @param {string} root
 * @returns {string | undefined}
 */
function belowRoot(path, root) {
  if (!isAbsolute(path)) return path;
  const trimmed = root.replace(/[\\/]+$/, "");
  if (trimmed && path.length > trimmed.length && path.startsWith(trimmed) && SEPARATORS.test(path[trimmed.length])) return path.slice(trimmed.length + 1);
  return undefined;
}

/**
 * Whether a path the tool listed lies in a `.littlewhale` folder inside the folder searched: one of its folders below
 * the root, either separator, is the folder's name. A file merely named like it (`.littlewhalerc`, `notes.littlewhale`)
 * is the project's, and so is an absolute path that does not start with the root, since dropping a project file is
 * the worse error.
 * @param {string} path  a path as `glob` lists it, relative to the working directory or absolute
 * @param {string} [root]  the search's root, as `glob` gives it in its value; "." when not given
 * @returns {boolean}
 */
export function inEngineFolder(path, root = ".") {
  const below = belowRoot(path, root);
  return below !== undefined && below.split(SEPARATORS).slice(0, -1).includes(ENGINE_FOLDER);
}

/**
 * A glob result's value without the paths in a `.littlewhale` folder inside the folder searched, in the same order,
 * or undefined when it lists none of them, so a result without such paths stays exactly as the tool gave it.
 * @param {{ root: string, paths: string[] }} value  the value `glob` returned
 * @returns {{ root: string, paths: string[] } | undefined}
 */
export function withoutEngineFolder(value) {
  if (!Array.isArray(value?.paths)) return undefined;
  const inside = (path) => inEngineFolder(path, value.root);
  if (!value.paths.some(inside)) return undefined;
  return { root: value.root, paths: value.paths.filter((path) => !inside(path)) };
}
