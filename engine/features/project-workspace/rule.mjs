// The project-workspace rules, as plain functions: where a session's working directory may be (a folder inside the
// environment's folder, compared after its links are resolved, with a function the caller gives), and which tool
// calls the `worktrees` option refuses. The texts a client or a model reads are here. plugin.mjs applies them.
import { homedir } from "node:os";
import { isAbsolute, resolve } from "node:path";
import { isInside } from "../environment/rule.mjs";

/** The tools that move an agent into a git worktree, which `worktrees: false` refuses. Leaving one is always allowed. */
export const WORKTREE_TOOLS = ["enter_worktree"];

/**
 * Sent to the client when a working directory outside the environment is asked for.
 * @param {string} path  as the client wrote it
 * @param {string} folder
 * @returns {string}
 */
export function outsideText(path, folder) {
  return `The working directory cannot be ${path}: it is outside the environment's folder, ${folder}. Choose a folder inside ${folder}.`;
}

/** Sent to the client when the path is empty. */
export const EMPTY_TEXT = "The working directory needs a path: a folder inside the environment, absolute or relative to the current one.";

/**
 * Sent to the model when it calls a worktree tool and its agent's `worktrees` is off.
 * @param {string} tool
 * @returns {string}
 */
export function worktreesOffText(tool) {
  return `${tool} was refused: this agent may not move into a git worktree here. Keep working in the current folder.`;
}

/**
 * A directory as DeepSeek Harness's working-directory service resolves it: `~` is the home folder, a relative path
 * is relative to the session's current directory.
 * @param {string} path
 * @param {string} current
 * @returns {string}
 */
export function resolveDirectory(path, current) {
  if (path === "~") return homedir();
  if (path.startsWith("~/")) return resolve(homedir(), path.slice(2));
  return isAbsolute(path) ? resolve(path) : resolve(current, path);
}

/**
 * Whether a session may work in a directory.
 * @param {object} input
 * @param {string} input.path  as the client wrote it
 * @param {string} input.folder  the environment's real path
 * @param {string} input.current  the session's current directory
 * @param {(path: string) => string} [input.real]  resolves a path's links; as written by default
 * @returns {{ ok: true, path: string } | { ok: false, error: string }}  `path` is the real one
 */
export function checkDirectory({ path, folder, current, real = (value) => value }) {
  if (typeof path !== "string" || !path) return { ok: false, error: EMPTY_TEXT };
  const target = real(resolveDirectory(path, current));
  if (!isInside(folder, target)) return { ok: false, error: outsideText(path, folder) };
  return { ok: true, path: target };
}

/**
 * Whether a call is refused because its agent may not move into a worktree.
 * @param {string} tool
 * @param {boolean} worktrees  the agent's option
 * @returns {boolean}
 */
export function refusesWorktree(tool, worktrees) {
  return !worktrees && WORKTREE_TOOLS.includes(tool);
}
