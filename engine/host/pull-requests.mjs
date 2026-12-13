// The engine's internal pull requests, on the host side: the store of records and the delivery of a branch to an
// upstream. Records are kept in the pull-requests feature's folder, outside every working folder, so only the host
// reads and writes them: one folder per repository, named after the repository's folder (`LittleWhale`, then
// `LittleWhale-2` for another repository of the same name), with a `repository.json` that holds the repository's
// path and the last number given. Each pull request is `<NNNN>-<slug>.md` and `<NNNN>-<slug>.diff`, created
// exclusively and never overwritten; only a state change rewrites the `.md` file's state and update time. The host
// creates the pull requests of one repository one at a time: `begin` takes the repository's lock and a number, and
// `finish` (delivery, then the record) or `abort` gives it back. Under the lock, `begin` refuses when the records
// in state open are as many as the maxOpen option allows, so two nodes cannot both pass the limit; the family's
// tools bring the states up to date from git first. Delivery is the one git command the host runs
// unconfined, in the upstream: a fetch of the branch from the working folder. The host builds the branch name
// itself. It answers the pull-requests family's bridge requests (`list`, `read`, `states`, `begin`, `finish`,
// `abort`), and keeps in memory the base each working folder's last start chose (`start`, `base`), so a create uses
// the base its change was made on even if the upstream checked out another branch since. It runs no git in the
// working folder, which the family's tools do through the sandbox. Git is injected, so unit tests need none.
import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdir, readdir, readFile, realpath, rename, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { branchName, prefixProblem, recordName } from "../tools/pull-requests/naming.mjs";
import { parseRecord, recordText, STATES, storedDiff, withState } from "../tools/pull-requests/record.mjs";
import {
  branchExistsReason, deliveryFailedText, fetchExitReason, gitReason, invalidOptionText, NODE_CLOSED_TEXT, NOT_RESERVED_TEXT, notFoundText, PullRequestError, recordExistsText, tooManyOpenText, unknownRequestText,
} from "../tools/pull-requests/texts.mjs";
import { GIT_ENV } from "../tools/repos/git.mjs";

/** How long a `begin` may hold a repository's lock without `finish` or `abort`: a commit takes seconds, not this. */
export const LOCK_TIMEOUT_MS = 10 * 60 * 1000;

/** The file in a repository's folder that names the repository and the last number given. */
export const REPOSITORY_FILE = "repository.json";

/** The most a git command the host runs may print, so a runaway output cannot fill memory. */
const GIT_OUTPUT_BYTES = 8 * 1024 * 1024;

/** How long a git command the host runs may take: a local fetch of one branch takes seconds. */
export const GIT_TIMEOUT_MS = 5 * 60 * 1000;

/** A commit's full name as git writes it: the only commit a start's base is kept as. */
const FULL_SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

/** A branch name a start's base is kept as: one git cannot read as an option. */
const BRANCH = /^[A-Za-z0-9._][A-Za-z0-9._/-]*$/;

/**
 * Run git unconfined, without a prompt for credentials.
 * @param {string[]} args
 * @param {{ cwd: string }} options
 * @returns {Promise<{ exitCode: number | null, stdout: string, stderr: string }>}
 */
export function runGit(args, { cwd }) {
  return new Promise((resolve) => {
    execFile("git", args, { cwd, env: { ...process.env, ...GIT_ENV }, maxBuffer: GIT_OUTPUT_BYTES, timeout: GIT_TIMEOUT_MS }, (error, stdout, stderr) => {
      resolve({ exitCode: error ? (typeof error.code === "number" ? error.code : 1) : 0, stdout: String(stdout ?? ""), stderr: String(stderr ?? "") || (error && typeof error.code !== "number" ? error.message : "") });
    });
  });
}

/**
 * The arguments of the delivery: the upstream fetches the branch from the working folder into a branch of the same
 * name, without tags, touching neither its working tree nor its other branches.
 * @param {string} upstream
 * @param {string} workingFolder
 * @param {string} branch  built by the host
 * @returns {string[]}
 */
export function deliveryArgs(upstream, workingFolder, branch) {
  return ["-C", upstream, "fetch", "--no-tags", "--", workingFolder, `refs/heads/${branch}:refs/heads/${branch}`];
}

/** A pull request's number from a record's file name, or null. */
const numberOf = (name) => {
  const match = /^(\d+)-.*\.md$/.exec(name);
  return match ? Number(match[1]) : null;
};

/** Write a file through a temporary one, so a reader never sees half of it. */
async function replaceFile(path, text) {
  const temporary = `${path}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
  await writeFile(temporary, text);
  await rename(temporary, path);
}

/** A file's text, or null when it cannot be read. */
async function readText(path) {
  try {
    return await readFile(path, "utf8");
  } catch {
    return null;
  }
}

/**
 * Start the engine's pull-request store.
 * @param {object} [input]
 * @param {(args: string[], options: { cwd: string }) => Promise<{ exitCode: number | null, stdout: string, stderr: string }>} [input.git]
 * @param {() => Date} [input.now]
 * @param {number} [input.lockTimeoutMs]
 * @param {(level: string, message: string, detail?: unknown) => void} [input.log]
 * @returns {{ request: (context: { node: string, environment: string, settings: import("../features/pull-requests/settings.mjs").PullRequestSettings }, params: object) => Promise<unknown>, release: (node: string) => void }}
 */
export function createPullRequests({ git = runGit, now = () => new Date(), lockTimeoutMs = LOCK_TIMEOUT_MS, log = () => {} } = {}) {
  /** The tail of each repository's queue of `begin`s, by repository path. */
  const queues = new Map();
  /** The pull requests begun and not finished, by token. */
  const held = new Map();
  /** How many times each node has closed, so a begin that waited through a close gives up. */
  const closings = new Map();
  /** The base the last `pull_request_start` chose, by repository and working folder: `{ base, commit }`. */
  const bases = new Map();

  /** Take a repository's lock; resolves with the function that gives it back. */
  const lock = (key) => {
    const before = queues.get(key) ?? Promise.resolve();
    let release;
    const mine = new Promise((resolve) => (release = resolve));
    const tail = before.then(() => mine);
    queues.set(key, tail);
    tail.then(() => {
      if (queues.get(key) === tail) queues.delete(key);
    });
    return before.then(() => release);
  };

  /** The repository a node's pull requests belong to: the upstream, else the working folder, by its real path. */
  const repositoryOf = async ({ environment, settings }) => {
    const path = settings.upstream ?? environment;
    try {
      return await realpath(path);
    } catch {
      return path;
    }
  };

  /**
   * The folder that holds a repository's records, and its `repository.json`; null when it has none and `create` is
   * false. A new folder is named after the repository's folder, with `-2`, `-3`, … when the name is taken.
   */
  const folderOf = async (folder, repository, create) => {
    let names = [];
    try {
      names = await readdir(folder);
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
    for (const name of names) {
      const text = await readText(join(folder, name, REPOSITORY_FILE));
      if (!text) continue;
      try {
        const meta = JSON.parse(text);
        if (meta?.path === repository) return { path: join(folder, name), meta };
      } catch {
        // Not a repository's folder.
      }
    }
    if (!create) return null;
    await mkdir(folder, { recursive: true });
    const base = basename(repository) || "repository";
    for (let index = 1; ; index++) {
      const path = join(folder, index === 1 ? base : `${base}-${index}`);
      try {
        await mkdir(path);
      } catch (error) {
        if (error.code === "EEXIST") continue;
        throw error;
      }
      const meta = { path: repository, lastNumber: 0 };
      await writeFile(join(path, REPOSITORY_FILE), `${JSON.stringify(meta, null, 2)}\n`, { flag: "wx" });
      return { path, meta };
    }
  };

  /** Every record of a repository's folder, newest first, each with its `.md` file's path. */
  const recordsOf = async (place) => {
    if (!place) return [];
    const items = [];
    for (const name of await readdir(place.path)) {
      if (numberOf(name) === null) continue;
      const path = join(place.path, name);
      const record = parseRecord((await readText(path)) ?? "");
      if (record) items.push({ ...record, path });
    }
    return items.sort((a, b) => b.number - a.number);
  };

  const reserve = async (context, params) => {
    const closed = closings.get(context.node) ?? 0;
    const problem = prefixProblem(context.settings.branchPrefix);
    if (problem) throw new PullRequestError("INVALID_OPTION", invalidOptionText(problem));
    const repository = await repositoryOf(context);
    const release = await lock(repository);
    try {
      if ((closings.get(context.node) ?? 0) !== closed) throw new PullRequestError("NODE_CLOSED", NODE_CLOSED_TEXT);
      const place = await folderOf(context.settings.folder, repository, true);
      const maxOpen = context.settings.maxOpen ?? null;
      if (maxOpen !== null) {
        const open = (await recordsOf(place)).filter((record) => record.state === "open").length;
        if (open >= maxOpen) throw new PullRequestError("TOO_MANY_OPEN", tooManyOpenText(open, maxOpen));
      }
      const numbers = (await readdir(place.path)).map(numberOf).filter((number) => number !== null);
      // A number whose branch the working folder already has (left by a create that did not finish) is skipped.
      const taken = new Set(Array.isArray(params.branches) ? params.branches.map(String) : []);
      let number = Math.max(Number(place.meta.lastNumber) || 0, ...numbers, 0) + 1;
      while (taken.has(branchName(context.settings.branchPrefix, number, String(params.title ?? "")))) number++;
      const token = randomBytes(12).toString("hex");
      const timer = setTimeout(() => {
        log("warn", `A pull request of ${repository} held its number ${number} past ${lockTimeoutMs} ms; it was let go.`);
        free(token);
      }, lockTimeoutMs);
      timer.unref?.();
      const title = String(params.title ?? "");
      held.set(token, { node: context.node, release, timer, repository, place, number, branch: branchName(context.settings.branchPrefix, number, title), name: recordName(number, title) });
      return { token, number, branch: held.get(token).branch, repository };
    } catch (error) {
      release();
      throw error;
    }
  };

  const free = (token) => {
    const entry = held.get(token);
    if (!entry) return;
    held.delete(token);
    clearTimeout(entry.timer);
    entry.release();
  };

  const deliver = async (upstream, environment, branch) => {
    const existing = await git(["-C", upstream, "rev-parse", "--verify", "--quiet", `refs/heads/${branch}`], { cwd: upstream });
    if (existing.exitCode === 0) throw new PullRequestError("DELIVERY_FAILED", deliveryFailedText(branch, upstream, branchExistsReason(branch)));
    const fetched = await git(deliveryArgs(upstream, environment, branch), { cwd: upstream });
    if (fetched.exitCode !== 0) throw new PullRequestError("DELIVERY_FAILED", deliveryFailedText(branch, upstream, gitReason(fetched) || fetchExitReason(fetched.exitCode)));
  };

  const finish = async (context, params) => {
    const entry = held.get(params.token);
    if (!entry || entry.node !== context.node) throw new PullRequestError("NOT_RESERVED", NOT_RESERVED_TEXT);
    try {
      const input = params.record ?? {};
      entry.place.meta.lastNumber = entry.number;
      await replaceFile(join(entry.place.path, REPOSITORY_FILE), `${JSON.stringify(entry.place.meta, null, 2)}\n`);
      if (context.settings.upstream) await deliver(entry.repository, context.environment, entry.branch);
      const time = now().toISOString();
      const record = {
        number: entry.number,
        title: String(input.title ?? ""),
        state: "open",
        branch: entry.branch,
        base: String(input.base ?? ""),
        baseCommit: String(input.baseCommit ?? ""),
        commit: String(input.commit ?? ""),
        repository: entry.repository,
        author: `${context.settings.authorName} <${context.settings.authorEmail}>`,
        createdAt: time,
        updatedAt: time,
        files: (Array.isArray(input.files) ? input.files : []).map((file) => ({
          path: String(file?.path ?? ""),
          additions: Number.isInteger(file?.additions) ? file.additions : null,
          deletions: Number.isInteger(file?.deletions) ? file.deletions : null,
        })),
        body: String(input.body ?? ""),
      };
      const path = join(entry.place.path, `${entry.name}.md`);
      try {
        await writeFile(path, recordText(record), { flag: "wx" });
        await writeFile(join(entry.place.path, `${entry.name}.diff`), storedDiff(String(params.diff ?? "")), { flag: "wx" });
      } catch (error) {
        if (error.code === "EEXIST") throw new PullRequestError("RECORD_EXISTS", recordExistsText(entry.number, entry.place.path));
        throw error;
      }
      return { path, number: entry.number, branch: entry.branch };
    } finally {
      free(params.token);
    }
  };

  const list = async (context) => {
    const repository = await repositoryOf(context);
    const place = await folderOf(context.settings.folder, repository, false);
    return { repository: { name: basename(repository), path: repository }, items: await recordsOf(place) };
  };

  const read = async (context, params) => {
    const { items } = await list(context);
    const item = items.find((record) => record.number === params.number);
    if (!item) throw new PullRequestError("NOT_FOUND", notFoundText(params.number, items.map((record) => record.number).sort((a, b) => a - b)));
    return { item, diff: (await readText(item.path.replace(/\.md$/, ".diff"))) ?? "" };
  };

  const states = async (context, params) => {
    const { items } = await list(context);
    let updated = 0;
    for (const change of Array.isArray(params.changes) ? params.changes : []) {
      const item = items.find((record) => record.number === change?.number);
      if (!item || !STATES.includes(change.state) || item.state === change.state) continue;
      const text = await readText(item.path);
      if (text === null) continue;
      await replaceFile(item.path, withState(text, change.state, now().toISOString()));
      item.state = change.state;
      updated++;
    }
    return { updated };
  };

  /** The key of a working folder's start: its repository and the folder itself. */
  const startKey = async (context) => `${await repositoryOf(context)}\n${context.environment}`;

  /** Keep the base a start chose, when it is a branch name and a full commit; anything else forgets it. */
  const start = async (context, params) => {
    const key = await startKey(context);
    const valid = typeof params.base === "string" && BRANCH.test(params.base) && typeof params.commit === "string" && FULL_SHA.test(params.commit);
    if (valid) bases.set(key, { base: params.base, commit: params.commit });
    else bases.delete(key);
    return { kept: valid };
  };

  const operations = {
    list,
    start,
    base: async (context) => bases.get(await startKey(context)) ?? null,
    read,
    states,
    begin: reserve,
    finish,
    abort: async (_context, params) => {
      const entry = held.get(params.token);
      if (entry?.node === _context.node) free(params.token);
      return { aborted: Boolean(entry) };
    },
  };

  return {
    /**
     * Answer one of the family's requests for a node.
     * @param {{ node: string, environment: string, settings: import("../features/pull-requests/settings.mjs").PullRequestSettings }} context
     * @param {{ op: string }} params
     */
    async request(context, params = {}) {
      const operation = Object.hasOwn(operations, params.op) ? operations[params.op] : null;
      if (!operation) throw new PullRequestError("UNKNOWN_REQUEST", unknownRequestText(params.op));
      return operation(context, params);
    },
    /**
     * Let go of every number a node holds, when the node closes.
     * @param {string} node
     */
    release(node) {
      closings.set(node, (closings.get(node) ?? 0) + 1);
      for (const [token, entry] of held) if (entry.node === node) free(token);
    },
  };
}
