// The repository cache: one tracking checkout per remote and branch, cloned when missing, reused when its origin
// matches, and fetched and hard-reset on a refresh ("newest wins"). Ported from Kilo Code (MIT, commit 7c44bcc),
// packages/core/src/repository-cache.ts (`ensure`) and the git operations it calls in packages/core/src/git.ts
// (`clone` with depth 100, `fetchRemotes`, `fetchBranch`, `checkoutRemoteBranch`, `resetHard`, `head`, `branch`,
// `defaultRemoteBranch`). Git runs through the function the caller gives, which starts it (sandboxed, in the
// plugin); this module decides which commands run and what their failures say. Kilo's file lock becomes a lock per
// folder in this process.
import { existsSync, mkdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { cachePath, parseReference, sameRepository, validateBranch } from "./repository.mjs";

/** Kilo's clone depth (git.ts `clone`). */
export const CLONE_DEPTH = 100;

/** A git operation that failed: `operation` is what Kilo calls its error (`clone`, `fetch`, `checkout`, `reset`). */
export class CacheError extends Error {
  /**
   * @param {string} operation
   * @param {string} message
   */
  constructor(operation, message) {
    super(message);
    this.name = "CacheError";
    this.operation = operation;
  }
}

/**
 * @typedef {(args: string[], options: { cwd: string }) => Promise<{ exitCode: number | null, stdout: string, stderr: string }>} GitRunner
 */

/**
 * Run one git operation, failing with git's own words (git.ts `operation`).
 * @param {GitRunner} git
 * @param {string} operation
 * @param {string} cwd
 * @param {string[]} args
 */
async function operate(git, operation, cwd, args) {
  const result = await git(args, { cwd });
  if (result.exitCode === 0) return;
  throw new CacheError(operation, result.stderr.trim() || result.stdout.trim() || `Git ${operation} failed`);
}

/** The trimmed output of a git query, or undefined when it failed or said nothing. */
async function query(git, cwd, args) {
  const result = await git(args, { cwd });
  return result.exitCode === 0 ? result.stdout.trim() || undefined : undefined;
}

/** A lock per key: each call waits for the one before it on the same key. */
export function createLocks() {
  const tails = new Map();
  return {
    /**
     * @template T
     * @param {string} key
     * @param {() => Promise<T>} work
     * @returns {Promise<T>}
     */
    async with(key, work) {
      const before = tails.get(key) ?? Promise.resolve();
      const turn = before.then(work, work);
      const tail = turn.catch(() => {});
      tails.set(key, tail);
      try {
        return await turn;
      } finally {
        if (tails.get(key) === tail) tails.delete(key);
      }
    },
  };
}

/**
 * Make a repository ready in the cache (repository-cache.ts `ensure`).
 * @param {{ reference: import("./repository.mjs").Reference, refresh?: boolean, branch?: string, root: string, git: GitRunner, locks: ReturnType<typeof createLocks> }} input
 * @returns {Promise<{ repository: string, host: string, remote: string, localPath: string, status: "cached" | "cloned" | "refreshed", head?: string, branch?: string }>}
 */
export async function ensureRepository({ reference, refresh = false, branch, root, git, locks }) {
  if (branch) validateBranch(branch);
  const repository = reference.label;
  const localPath = cachePath(root, reference, branch);
  const cloneTarget = parseReference(reference.remote) ?? reference;
  return locks.with(localPath, async () => {
    mkdirSync(dirname(localPath), { recursive: true });
    // Reuse requires the checkout to live exactly at the cache path with a matching origin; any enclosing
    // repository (the environment's own) does not count.
    const atRoot = existsSync(join(localPath, ".git"));
    const origin = atRoot ? await query(git, localPath, ["remote", "get-url", "origin"]) : undefined;
    const originReference = origin ? parseReference(origin) : undefined;
    const reuse = Boolean(atRoot && originReference && sameRepository(originReference, cloneTarget));
    if (!reuse && existsSync(localPath)) rmSync(localPath, { recursive: true, force: true });
    const status = !reuse ? "cloned" : refresh ? "refreshed" : "cached";

    if (status === "cloned") {
      await operate(git, "clone", dirname(localPath), ["clone", "--depth", String(CLONE_DEPTH), ...(branch ? ["--branch", branch] : []), "--", reference.remote, localPath]);
      if (!existsSync(join(localPath, ".git"))) throw new CacheError("clone", "Cloned repository could not be opened");
    }
    if (status === "refreshed") {
      await operate(git, "fetch", localPath, ["fetch", "--all", "--prune"]);
      if (branch) await operate(git, "fetch", localPath, ["fetch", "origin", `+refs/heads/${branch}:refs/remotes/origin/${branch}`]);
      // Checking out the tracked ref before resetting keeps the checkout self-healing even if it was left on
      // another branch.
      const tracked = branch ?? (await query(git, localPath, ["symbolic-ref", "refs/remotes/origin/HEAD"]))?.replace(/^refs\/remotes\/origin\//, "");
      if (tracked) await operate(git, "checkout", localPath, ["checkout", "-B", tracked, `origin/${tracked}`]);
      const target = tracked ?? (await query(git, localPath, ["symbolic-ref", "--quiet", "--short", "HEAD"]));
      await operate(git, "reset", localPath, ["reset", "--hard", target ? `origin/${target}` : "HEAD"]);
    }
    const head = await query(git, localPath, ["rev-parse", "HEAD"]);
    const current = await query(git, localPath, ["symbolic-ref", "--quiet", "--short", "HEAD"]);
    return { repository, host: reference.host, remote: reference.remote, localPath, status, ...(head ? { head } : {}), ...(current ? { branch: current } : {}) };
  });
}

/**
 * The text the model reads of a ready repository (repo_clone.ts).
 * @param {{ repository: string, status: string, localPath: string, branch?: string, head?: string }} result
 * @returns {string}
 */
export function cloneText({ repository, status, localPath, branch, head }) {
  return [`Repository ready: ${repository}`, `Status: ${status}`, `Local path: ${localPath}`, ...(branch ? [`Branch: ${branch}`] : []), ...(head ? [`HEAD: ${head}`] : [])].join("\n");
}
