// The pull-requests feature's options, read as the family's tools and the engine's host use them: where the records
// are kept, the upstream repository, the base branch, the branch prefix, the commits' author, and how many pull
// requests may be open at once. A place resolves
// `<home>` to the engine's home, `~` to the user's, and `<source>` to the root of the repository that holds this
// engine; a relative records folder is inside the engine's home, a relative upstream inside the working folder.
// Pure: it reads no file. It decides nothing about git.
import { homedir } from "node:os";
import { isAbsolute, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** The root of the repository that holds this engine: what `<source>` names. */
export const SOURCE_ROOT = fileURLToPath(new URL("../../../", import.meta.url)).replace(/[\\/]+$/, "");

/** The options' values when the feature is not part of the harness, and what an empty text falls back to. */
export const DEFAULTS = {
  pullRequestsFolder: "<home>/pull-requests",
  upstream: "",
  baseBranch: "",
  branchPrefix: "",
  authorName: "LittleWhale",
  authorEmail: "agent@littlewhale.invalid",
  maxOpen: null,
};

/** The range of maxOpen, as the feature declares it: one open pull request at least, a thousand at most. */
export const MAX_OPEN_RANGE = { min: 1, max: 1000 };

/**
 * @typedef {object} PullRequestSettings
 * @property {string} folder  the folder records are kept in, resolved
 * @property {string | null} upstream  the upstream repository's folder, resolved; null for the working folder's own
 * @property {string} baseBranch  empty: the branch the repository has checked out
 * @property {string} branchPrefix
 * @property {string} authorName
 * @property {string} authorEmail
 * @property {number | null} maxOpen  how many pull requests may be open at once; null for any number
 */

/**
 * A place as an option writes it, resolved to a folder.
 * @param {string} text
 * @param {{ home: string, environment: string, user?: string }} places
 * @param {string} relativeTo  the folder a relative path is inside
 * @returns {string}
 */
export function resolvePlace(text, { home, user = homedir() }, relativeTo) {
  const value = String(text).trim();
  if (value === "<source>") return SOURCE_ROOT;
  if (value === "~") return user;
  if (value.startsWith("~/")) return resolve(user, value.slice(2));
  if (value === "<home>") return home;
  if (value.startsWith("<home>/")) return resolve(home, value.slice("<home>/".length));
  return isAbsolute(value) ? resolve(value) : resolve(relativeTo, value);
}

/**
 * The feature's options as the tools and the host use them.
 * @param {Record<string, unknown> | undefined} options  the harness's `pull-requests` options; undefined when the
 *   feature is not part of it
 * @param {{ home: string, environment: string, user?: string }} places
 * @returns {PullRequestSettings}
 */
export function pullRequestSettings(options, places) {
  const text = (id) => {
    const value = typeof options?.[id] === "string" ? options[id].trim() : "";
    return value || DEFAULTS[id];
  };
  const upstreamText = text("upstream");
  const upstream = upstreamText ? resolvePlace(upstreamText, places, places.environment) : null;
  return {
    folder: resolvePlace(text("pullRequestsFolder"), places, places.home),
    upstream: upstream && upstream !== resolve(places.environment) ? upstream : null,
    baseBranch: text("baseBranch"),
    branchPrefix: text("branchPrefix"),
    authorName: text("authorName"),
    authorEmail: text("authorEmail"),
    maxOpen: maxOpenOf(options?.maxOpen),
  };
}

/**
 * The maxOpen option as a limit: an integer in its range, else null (no limit). The definition refuses any other
 * value before a node opens; this keeps a value that slipped past from limiting anything.
 * @param {unknown} value
 * @returns {number | null}
 */
export function maxOpenOf(value) {
  return Number.isInteger(value) && value >= MAX_OPEN_RANGE.min && value <= MAX_OPEN_RANGE.max ? value : null;
}
