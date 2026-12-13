// What each pull-request tool does, as a sequence of git commands and requests to the engine's host: preparing the
// working folder for a new change, publishing a change, listing pull requests, and reading one, and refreshing the
// states of open pull requests from git first. Git and the host are given (plugin.mjs runs git through the sandbox
// and asks the host over the bridge), so this module decides the order and reads the answers; the rules it applies
// are the pure modules': arguments.mjs, naming.mjs, numstat.mjs, status.mjs, texts.mjs.
import { existsSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { createArguments, listArguments, readArguments } from "./arguments.mjs";
import { parseNumstat } from "./numstat.mjs";
import { storedDiff } from "./record.mjs";
import { changedFiles } from "./status.mjs";
import {
  alreadyPublishedText, createdText, gitFailedText, gitReason, listText, NO_COMMIT_TEXT, noBaseText, NOT_A_REPOSITORY_TEXT, nothingToPublishText, PullRequestError, readText, startText, stashMessage,
  tooManyOpenText, unstashableText, upstreamNoBaseText, upstreamUnavailableText,
} from "./texts.mjs";

/** The engine's own folder in an environment, which is never part of a change. */
export const ENGINE_FOLDER = ".littlewhale";

/**
 * The pathspec of a change: every file of the working folder but the engine's folder. The tools name it on each
 * command rather than write `.git/info/exclude`, so they write nothing in `.git` outside git itself.
 */
export const CHANGE_PATHSPEC = ["--", ".", `:(exclude)${ENGINE_FOLDER}`];

/** The pathspec of a change in a repository whose own ignore rules already leave the engine's folder out. */
export const WHOLE_FOLDER_PATHSPEC = ["--", "."];

/**
 * The pathspec of a change in this working folder. Git refuses `stash push` and `add` when a pathspec names a
 * path its ignore rules cover, even to exclude it ("The following paths are ignored by one of your .gitignore
 * files"), so where the repository ignores the engine's folder, as a client that prepares a working copy may have
 * it do, the folder is left to those rules.
 * @param {Io} io
 * @returns {Promise<string[]>}
 */
export async function changePathspec(io) {
  // Without --quiet, which takes one path only: git exits 0 when it ignores either spelling.
  const ignored = await io.git(["check-ignore", "--", ENGINE_FOLDER, `${ENGINE_FOLDER}/`]);
  return ignored.exitCode === 0 ? WHOLE_FOLDER_PATHSPEC : CHANGE_PATHSPEC;
}

/** Where the upstream's branches are fetched to in the working folder. */
export const UPSTREAM_REFS = "refs/remotes/upstream";

/** The branches tried, in order, as the base of a repository without an upstream or a baseBranch. */
export const DEFAULT_BASES = ["main", "master"];

/** A commit's name as git writes it, so nothing else from a record reaches git. */
const SHA = /^[0-9a-f]{7,64}$/;

/** What git says when the upstream itself cannot be read; any other failure of the fetch is reported in git's words. */
const UNREADABLE = /does not appear to be a git repository|Could not read from remote repository|unable to access|not a git repository/i;

/**
 * @typedef {object} GitResult
 * @property {number | null} exitCode
 * @property {string} stdout
 * @property {string} stderr
 */

/**
 * @typedef {object} Io
 * @property {(args: string[], options?: { cwd?: string }) => Promise<GitResult>} git  runs git, in the working folder unless `cwd` says
 * @property {(op: string, params?: object) => Promise<any>} host  a request to the engine's host
 * @property {string} environment  the working folder, as a real path
 * @property {{ upstream: string | null, baseBranch: string, authorName: string, authorEmail: string, maxOpen?: number | null }} settings
 * @property {() => Date} now
 */

/** Whether a folder is a bare repository. */
function isBare(path) {
  return existsSync(join(path, "HEAD")) && existsSync(join(path, "objects"));
}

/**
 * The git helpers of one call.
 * @param {Io} io
 */
function gitOf(io) {
  const must = async (args, cwd) => {
    const result = await io.git(args, cwd ? { cwd } : {});
    if (result.exitCode !== 0) throw new PullRequestError("GIT_FAILED", gitFailedText(args, result));
    return result.stdout;
  };
  return { run: (args, cwd) => io.git(args, cwd ? { cwd } : {}), must };
}

/**
 * Refuse a working folder that is not a repository of its own (a `.git` whose repository is the folder itself, not
 * one around it), and an upstream that is missing or no repository.
 * @param {Io} io
 */
async function checkPlaces(io) {
  if (!existsSync(join(io.environment, ".git"))) throw new PullRequestError("NOT_A_REPOSITORY", NOT_A_REPOSITORY_TEXT);
  const top = await io.git(["rev-parse", "--show-toplevel"]);
  if (top.exitCode !== 0 || resolve(top.stdout.trim()) !== resolve(io.environment)) throw new PullRequestError("NOT_A_REPOSITORY", NOT_A_REPOSITORY_TEXT);
  const upstream = io.settings.upstream;
  if (!upstream) return;
  if (!existsSync(upstream)) throw new PullRequestError("UPSTREAM_UNAVAILABLE", upstreamUnavailableText(upstream, "missing"));
  if (!existsSync(join(upstream, ".git")) && !isBare(upstream)) throw new PullRequestError("UPSTREAM_UNAVAILABLE", upstreamUnavailableText(upstream, "not-a-repository"));
}

/** Whether the working folder has a commit checked out (a repository just made with `git init` has none). */
async function hasCommit(io) {
  return (await io.git(["rev-parse", "--verify", "--quiet", "HEAD"])).exitCode === 0;
}

/**
 * The branch changes start from, and the ref of it in the working folder. With an upstream, its branches are
 * fetched first (stale ones pruned), and the base is `baseBranch` or the branch the upstream has checked out. Without
 * one, it is `baseBranch`, else `main`, `master`, the base of the working folder's last start, then the branch the
 * working folder is on.
 * @param {Io} io
 * @param {{ base: string, commit: string } | null} [remembered]  the base of the last `pull_request_start`
 * @returns {Promise<{ base: string, ref: string }>}
 */
async function baseOf(io, remembered = null) {
  const { run, must } = gitOf(io);
  const { upstream, baseBranch } = io.settings;
  const exists = async (ref) => (await run(["rev-parse", "--verify", "--quiet", `${ref}^{commit}`])).exitCode === 0;
  if (upstream) {
    const args = ["fetch", "--no-tags", "--prune", "--quiet", "--", upstream, `+refs/heads/*:${UPSTREAM_REFS}/*`];
    const fetched = await run(args);
    if (fetched.exitCode !== 0) {
      if (UNREADABLE.test(`${fetched.stderr}\n${fetched.stdout}`)) throw new PullRequestError("UPSTREAM_UNAVAILABLE", upstreamUnavailableText(upstream, "unreadable", gitReason(fetched)));
      throw new PullRequestError("GIT_FAILED", gitFailedText(args, fetched));
    }
    let base = baseBranch;
    if (!base) {
      const head = await run(["ls-remote", "--symref", "--", upstream, "HEAD"]);
      base = /^ref: refs\/heads\/(\S+)\tHEAD$/m.exec(head.stdout)?.[1] ?? "";
    }
    const ref = `${UPSTREAM_REFS}/${base}`;
    if (base && (await exists(ref))) return { base, ref };
    const branches = (await must(["for-each-ref", "--format=%(refname:lstrip=3)", `${UPSTREAM_REFS}/`])).split("\n").filter(Boolean);
    throw new PullRequestError("NO_BASE", base ? noBaseText(base, branches) : upstreamNoBaseText(upstream, branches));
  }
  const branches = async () => (await must(["for-each-ref", "--format=%(refname:short)", "refs/heads/"])).split("\n").filter(Boolean);
  if (baseBranch) {
    if (await exists(`refs/heads/${baseBranch}`)) return { base: baseBranch, ref: `refs/heads/${baseBranch}` };
    throw new PullRequestError("NO_BASE", noBaseText(baseBranch, await branches()));
  }
  const current = (await run(["symbolic-ref", "--quiet", "--short", "HEAD"])).stdout.trim();
  for (const base of [...DEFAULT_BASES, ...(remembered ? [remembered.base] : []), ...(current ? [current] : [])]) {
    if (await exists(`refs/heads/${base}`)) return { base, ref: `refs/heads/${base}` };
  }
  throw new PullRequestError("NO_BASE", noBaseText("", await branches()));
}

/**
 * The repository's pull requests, with the open ones' states brought up to date from git: merged when the commit is
 * in the base branch (an ancestor, or `git cherry` finds its change there), closed when its branch is gone. The
 * host rewrites the records that changed.
 * @param {Io} io
 * @returns {Promise<{ repository: { name: string, path: string }, items: object[] }>}
 */
async function refreshed(io) {
  const listed = await io.host("list");
  const cwd = listed.repository.path;
  const { run } = gitOf(io);
  const changes = [];
  for (const item of listed.items) {
    if (item.state !== "open" || !SHA.test(item.commit)) continue;
    const baseRef = `refs/heads/${item.base}`;
    let state = null;
    const ancestor = await run(["merge-base", "--is-ancestor", item.commit, baseRef], cwd);
    if (ancestor.exitCode === 0) state = "merged";
    else {
      const cherry = await run(["cherry", baseRef, item.commit, SHA.test(item.baseCommit) ? item.baseCommit : `${item.commit}~1`], cwd);
      if (cherry.exitCode === 0 && /^- /m.test(cherry.stdout)) state = "merged";
      else if ((await run(["rev-parse", "--verify", "--quiet", `refs/heads/${item.branch}`], cwd)).exitCode === 1) state = "closed";
    }
    if (state) {
      changes.push({ number: item.number, state });
      item.state = state;
    }
  }
  if (changes.length) await io.host("states", { changes });
  return listed;
}

/**
 * `pull_request_start`: the working folder on the base's latest commit, with uncommitted changes stashed.
 * @param {Io} io
 * @returns {Promise<string>}
 */
export async function startChange(io) {
  await checkPlaces(io);
  const { must } = gitOf(io);
  const { base, ref } = await baseOf(io, await io.host("base"));
  const pathspec = await changePathspec(io);
  const files = changedFiles(await must(["status", "--porcelain=v1", "-z", "--untracked-files=all", ...pathspec]));
  let stash = null;
  if (files) {
    // A stash needs a commit; checking out the base would drop the files or clash with them.
    if (!(await hasCommit(io))) throw new PullRequestError("NO_COMMIT", unstashableText(files));
    const message = stashMessage(io.now().toISOString());
    await must([...identity(io), "stash", "push", "--include-untracked", "--quiet", "-m", message, ...pathspec]);
    stash = { files, message };
  }
  await must(["checkout", "--quiet", "--detach", ref]);
  const commit = (await must(["rev-parse", "HEAD"])).trim();
  const subject = (await must(["log", "-1", "--format=%s", "HEAD"])).trim();
  // The host keeps the base, so the create that follows starts from it even if the upstream switches branches.
  await io.host("start", { base, commit });
  const { repository, items } = await refreshed(io);
  return startText({ repository: repository.name, commit, subject, base, stash, open: openCount(items), maxOpen: io.settings.maxOpen ?? null });
}

/** How many of a repository's pull requests are open. */
function openCount(items) {
  return items.filter((item) => item.state === "open").length;
}

/** The command-line settings that make the options' author the author and committer, with no signing or hooks. */
function identity(io) {
  return ["-c", `user.name=${io.settings.authorName}`, "-c", `user.email=${io.settings.authorEmail}`, "-c", "commit.gpgsign=false", "-c", `core.hooksPath=${process.platform === "win32" ? "NUL" : "/dev/null"}`];
}

/**
 * `pull_request_create`: every change committed to a new branch from the base, delivered and recorded by the host.
 * @param {Io} io
 * @param {object} args
 * @returns {Promise<string>}
 */
export async function createPullRequest(io, args) {
  const { title, body } = createArguments(args);
  await checkPlaces(io);
  const { run, must } = gitOf(io);
  if (!(await hasCommit(io))) throw new PullRequestError("NO_COMMIT", NO_COMMIT_TEXT);
  // With a limit, the states are brought up to date first, so a merged or deleted branch frees its place, and the
  // create is refused before anything is staged. The host checks again under its lock, where it gives out the number.
  const maxOpen = io.settings.maxOpen ?? null;
  if (maxOpen !== null) {
    const open = openCount((await refreshed(io)).items);
    if (open >= maxOpen) throw new PullRequestError("TOO_MANY_OPEN", tooManyOpenText(open, maxOpen));
  }
  // The base the last start chose, while the working folder still descends from its commit; else it is found again.
  const remembered = await io.host("base");
  let base;
  let baseCommit;
  if (remembered && (await run(["merge-base", "--is-ancestor", remembered.commit, "HEAD"])).exitCode === 0) {
    ({ base, commit: baseCommit } = remembered);
  } else {
    const found = await baseOf(io, remembered);
    base = found.base;
    baseCommit = (await must(["merge-base", "HEAD", found.ref])).trim();
  }
  await must(["add", "-A", ...(await changePathspec(io))]);
  // A change to the engine's folder that git tracks stays out of the commit too.
  await must(["reset", "--quiet", "--", ENGINE_FOLDER]);
  // Nothing new on a commit that is already a pull request: a second call would publish the same change again.
  if ((await run(["diff", "--cached", "--quiet", "HEAD"])).exitCode === 0) {
    const head = (await must(["rev-parse", "HEAD"])).trim();
    const published = (await io.host("list")).items.find((item) => item.commit === head);
    if (published) throw new PullRequestError("ALREADY_PUBLISHED", alreadyPublishedText(published.number, published.branch));
  }
  const same = await run(["diff", "--cached", "--quiet", baseCommit]);
  if (same.exitCode === 0) throw new PullRequestError("NOTHING_TO_PUBLISH", nothingToPublishText(base));
  if (same.exitCode !== 1) throw new PullRequestError("GIT_FAILED", gitFailedText(["diff"], same));
  // The host skips a number whose branch is already here, left by a create that did not finish.
  const branches = (await must(["for-each-ref", "--format=%(refname:short)", "refs/heads/"])).split("\n").filter(Boolean);
  const reserved = await io.host("begin", { title, branches });
  try {
    await must(["checkout", "--quiet", "-b", reserved.branch]);
    // The branch holds one commit from the base, whatever commits the working folder had made since.
    await must(["reset", "--quiet", "--soft", baseCommit]);
    const author = `${io.settings.authorName} <${io.settings.authorEmail}>`;
    await must([...identity(io), "commit", "--quiet", "--no-verify", "--cleanup=whitespace", `--author=${author}`, "-m", title, "-m", body]);
    const commit = (await must(["rev-parse", "HEAD"])).trim();
    const files = parseNumstat(await must(["diff", "--numstat", "-z", "--no-renames", baseCommit, commit]));
    // Cut here, before the bridge: a line past its limit would never reach the host.
    const diff = storedDiff(await must(["diff", "--no-color", "--no-ext-diff", "--no-textconv", "--no-renames", baseCommit, commit]));
    const finished = await io.host("finish", { token: reserved.token, record: { title, body, base, baseCommit, commit, files }, diff });
    return createdText({ number: finished.number, title, branch: finished.branch, base, baseCommit, files, path: finished.path });
  } catch (error) {
    await io.host("abort", { token: reserved.token }).catch(() => {});
    throw error;
  }
}

/**
 * `pull_request_list`: the pull requests of a state, newest first.
 * @param {Io} io
 * @param {object} args
 * @returns {Promise<string>}
 */
export async function listPullRequests(io, args) {
  const { state } = listArguments(args);
  await checkPlaces(io);
  const { repository, items } = await refreshed(io);
  return listText({ repository: repository.name ?? basename(repository.path), state, items: state === "all" ? items : items.filter((item) => item.state === state) });
}

/**
 * `pull_request_read`: one pull request in full.
 * @param {Io} io
 * @param {object} args
 * @returns {Promise<string>}
 */
export async function readPullRequest(io, args) {
  const { number } = readArguments(args);
  await checkPlaces(io);
  await refreshed(io);
  return readText(await io.host("read", { number }));
}
