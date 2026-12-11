// A remote git repository named the ways a model names one, as plain functions: a git URL, `host/path`, scp-style
// `user@host:path`, `github:owner/repo`, or GitHub's `owner/repo`; the branch names a clone may take; and the
// folder of the repository cache a reference is kept in. Ported from Kilo Code (MIT, commit 7c44bcc),
// packages/core/src/repository.ts (`parse`, `parseRemote`, `validateBranch`, `cachePath`, `same`), with its error
// texts. Kilo keeps its cache in its data folder; here the cache is a folder inside the environment
// (`REPOS_FOLDER`), so what an agent clones it may read under the environment's rules.
import { join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

/** The repository cache, relative to the environment folder. */
export const REPOS_FOLDER = ".littlewhale/repos";

/**
 * The variable that points GitHub shorthand at another base URL, as Kilo's `KILO_REPO_CLONE_GITHUB_BASE_URL` does;
 * read from the runtime's environment, which the host passes on from its own.
 */
export const GITHUB_BASE_ENV = "LITTLEWHALE_REPO_CLONE_GITHUB_BASE_URL";

/** Kilo's texts for a reference or a branch it cannot use (repository.ts). */
export const INVALID_REFERENCE_TEXT = "Repository must be a git URL, host/path reference, or GitHub owner/repo shorthand";
export const LOCAL_REPOSITORY_TEXT = "Local file repositories are not supported";
export const INVALID_BRANCH_TEXT = "Branch must contain only alphanumeric characters, /, _, ., and -, and cannot start with - or contain ..";

/** A reference Kilo cannot use: `kind` is `reference`, `local`, or `branch`. */
export class RepositoryError extends Error {
  /**
   * @param {string} kind
   * @param {string} message
   */
  constructor(kind, message) {
    super(message);
    this.name = "RepositoryError";
    this.kind = kind;
  }
}

/**
 * @typedef {object} Reference
 * @property {string} host  lowercased; may hold a port (`localhost:8080`)
 * @property {string} path  the segments joined by `/`
 * @property {string[]} segments
 * @property {string} [owner]
 * @property {string} repo
 * @property {string} remote  what git clones
 * @property {string} label  how the repository is named to the model
 * @property {string} [protocol]
 */

const normalizeInput = (input) => input.trim().replace(/^git\+/, "").replace(/#.*$/, "").replace(/\/+$/, "");
const trimGitSuffix = (input) => input.replace(/\.git$/, "");
const parts = (input) => input.split("/").map((item) => trimGitSuffix(item.trim())).filter(Boolean);
const safeHost = (input) => Boolean(input) && !input.startsWith("-") && !/[\s/\\]/.test(input);
const safeSegment = (input) => input !== "." && input !== ".." && !input.includes(":") && !/[\s/\\]/.test(input);
const hostLike = (input) => input.includes(".") || input.includes(":") || input === "localhost";
const withSlash = (input) => (input.endsWith("/") ? input : `${input}/`);

/**
 * GitHub's clone URL of a repository path, or one under the base the environment names.
 * @param {string} pathname
 * @param {Record<string, string | undefined>} env
 * @returns {string}
 */
function githubRemote(pathname, env) {
  const base = env[GITHUB_BASE_ENV];
  if (!base) return `https://github.com/${pathname}.git`;
  return new URL(`${pathname}.git`, withSlash(base)).href;
}

/** A remote reference from its host and segments, or undefined when one is unsafe. */
function buildRemote({ host, segments, remote, protocol }, env) {
  const kept = segments.map(trimGitSuffix).filter(Boolean);
  if (!safeHost(host) || !kept.length || kept.some((segment) => !safeSegment(segment))) return undefined;
  const repositoryPath = kept.join("/");
  const lower = host.toLowerCase();
  return {
    host: lower,
    path: repositoryPath,
    segments: kept,
    owner: kept.length === 2 ? kept[0] : undefined,
    repo: kept[kept.length - 1],
    remote: remote ?? (lower === "github.com" ? githubRemote(repositoryPath, env) : `https://${lower}/${repositoryPath}.git`),
    label: lower === "github.com" && kept.length === 2 ? repositoryPath : `${lower}/${repositoryPath}`,
    protocol,
  };
}

/** A `file:` reference, which parseRemote refuses. */
function buildFile({ url, remote }) {
  const filePath = normalize(fileURLToPath(url));
  const segments = filePath.split(/[\\/]+/).filter(Boolean);
  if (!segments.length) return undefined;
  return { host: "file", path: filePath, segments: segments.map((segment) => segment.replace(/:$/, "")), owner: undefined, repo: trimGitSuffix(segments.at(-1)), remote, label: filePath, protocol: "file:" };
}

/**
 * The reference a text names, or undefined (repository.ts `parse`).
 * @param {string} input
 * @param {Record<string, string | undefined>} [env]
 * @returns {Reference | undefined}
 */
export function parseReference(input, env = process.env) {
  const cleaned = normalizeInput(String(input ?? ""));
  if (!cleaned) return undefined;
  const githubPrefixed = cleaned.match(/^github:([^/\s]+)\/([^/\s]+)$/);
  if (githubPrefixed) return buildRemote({ host: "github.com", segments: [githubPrefixed[1], githubPrefixed[2]] }, env);
  if (!cleaned.includes("://")) {
    const scp = cleaned.match(/^(?:[^@/\s]+@)?([^:/\s]+):(.+)$/);
    if (scp) return buildRemote({ host: scp[1], segments: parts(scp[2]), remote: cleaned }, env);
    const direct = parts(cleaned);
    if (direct.length >= 2 && hostLike(direct[0])) return buildRemote({ host: direct[0], segments: direct.slice(1) }, env);
    if (direct.length === 2) return buildRemote({ host: "github.com", segments: direct }, env);
  }
  try {
    const url = new URL(cleaned);
    if (url.protocol === "file:") return buildFile({ url, remote: cleaned });
    const segments = parts(url.pathname);
    return buildRemote({ host: url.host, segments, remote: url.host === "github.com" ? githubRemote(segments.join("/"), env) : cleaned, protocol: url.protocol }, env);
  } catch {
    return undefined;
  }
}

/**
 * The remote reference a text names (repository.ts `parseRemote`).
 * @param {string} input
 * @param {Record<string, string | undefined>} [env]
 * @returns {Reference}
 * @throws {RepositoryError}
 */
export function parseRemote(input, env = process.env) {
  const reference = parseReference(input, env);
  if (!reference) throw new RepositoryError("reference", INVALID_REFERENCE_TEXT);
  if (reference.protocol === "file:") throw new RepositoryError("local", LOCAL_REPOSITORY_TEXT);
  return reference;
}

/**
 * Check a branch name (repository.ts `validateBranch`).
 * @param {string} branch
 * @throws {RepositoryError}
 */
export function validateBranch(branch) {
  if (/^[A-Za-z0-9/_.-]+$/.test(branch) && !branch.startsWith("-") && !branch.includes("..")) return;
  throw new RepositoryError("branch", INVALID_BRANCH_TEXT);
}

/**
 * The folder a reference is kept in: one per remote and branch, the branch percent-encoded (repository.ts
 * `cachePath`).
 * @param {string} root  the cache folder
 * @param {Reference} reference
 * @param {string} [branch]
 * @returns {string}
 */
export function cachePath(root, reference, branch) {
  const base = join(root, ...reference.host.split(":"), ...reference.segments);
  return branch ? `${base}@${encodeURIComponent(branch)}` : base;
}

/**
 * Whether two references name the same repository (repository.ts `same`).
 * @param {Reference} left
 * @param {Reference} right
 * @returns {boolean}
 */
export function sameRepository(left, right) {
  return `${left.host}/${left.path}` === `${right.host}/${right.path}`;
}

/**
 * The host name a reference reaches, without its port, for the network-egress feature's website policy.
 * @param {Reference} reference
 * @returns {string}
 */
export function hostnameOf(reference) {
  const host = reference.host;
  if (host.startsWith("[")) return host.slice(1, host.indexOf("]"));
  return host.split(":")[0];
}
