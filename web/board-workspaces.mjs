// Everything a Kanban board does with git, for the server to call: what a folder is (`inspect`), the directory it is
// given made ready (a repository, with working rules when it has none; a folder with files only when the person said
// yes), a branch and a linked worktree per ticket that has work, in
// LittleWhale's home and never inside the person's directory, what a work folder holds uncommitted (listed, or
// discarded, never committed), the worktree closed, a work folder brought up to date with the branch it was cut from
// (`update`), fast-forwards, the folder a merger works in, a branch's state,
// who authors a board's commits, and, the one command that is not git, the board's setup command run once in a work
// folder (`setup`). It decides
// nothing about the board (web/public/board.js does) and keeps no state but a queue per repository, shared by every
// instance and keyed by the repository's real path, so two calls never run git in the same repository at once.
//
// Every command runs git without a shell, with a timeout, in an environment that reads neither the machine's nor the
// user's git configuration (only the person's identity is read from it, by `authorFor`), and with the repository's
// hooks and fsmonitor switched off: the server runs outside every sandbox. Branch names are made by code (an id and
// a slug), refs are passed as `refs/heads/<name>` or commit ids, and paths come after `--`, so nothing a model wrote
// can be read as an option. Nothing here rewrites history; a branch is deleted only by `close` with `keepBranch:
// false`, and only the ticket's own branch. Of the person's repository it changes only what the board made: its
// branches, its worktrees under LittleWhale's home (a stale record of the person's own is never pruned), the first
// commit of a folder the person let it make a repository, the rules commit, fast-forwards, and the merge commits `update` makes on a ticket's own branch. What a work folder holds uncommitted is never committed by the board: `discard` and
// `close` throw it away (a merge, cherry-pick, revert, or rebase stopped half-way is aborted) and say what went,
// and only ever in a board's work folder, never in the person's directory.
import { execFile, spawn } from "node:child_process";
import { lstat, mkdir, readFile, readdir, realpath, stat, writeFile } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, normalize, resolve, sep } from "node:path";
import { makeOwnFolder, OWN_FOLDER } from "../engine/own-folder.mjs";
import { slugOf } from "../engine/tools/pull-requests/naming.mjs";

/** LittleWhale's identity, the author of what a team had the idea of and the committer of every board commit. */
export const LITTLEWHALE = { name: "LittleWhale", email: "agent@littlewhale.invalid" };
/** The trailer of a commit whose author is the person. */
export const TRAILER = `Co-authored-by: ${LITTLEWHALE.name} <${LITTLEWHALE.email}>`;
/** The branch an empty directory's new repository starts on. */
export const DEFAULT_BRANCH = "main";
/** The files that say a project has rules of its own, at the top of its repository. */
export const INSTRUCTION_FILES = ["AGENTS.md", "CLAUDE.md"];
/** Where a ticket's branch lives: `kanban/<ticket id>-<slug of its title>`. */
export const BRANCH_PREFIX = "kanban/";
/** Said wherever git is needed and the program is not there: at the board's preparation, and to every call after. */
export const GIT_MISSING = "The program git is not installed, or not on the PATH of LittleWhale's server. A board needs Git: install it from https://git-scm.com, then restart LittleWhale.";
/** How long one git command may take: a local branch, worktree, or commit takes seconds. */
export const GIT_TIMEOUT = 2 * 60 * 1000;
/** The most a git command may print, so a runaway output cannot fill memory. */
const GIT_OUTPUT_BYTES = 16 * 1024 * 1024;
/** Configuration every command runs with: no hook, no fsmonitor program, no signing prompt, paths as they are. */
const SETTINGS = ["-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false", "-c", "commit.gpgSign=false", "-c", "core.quotePath=false"];
/** An id a branch or a folder is made from: a board's or a ticket's. */
const ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,39}$/;

const RULES_MESSAGE = "Add the project's working rules\n\nWritten by LittleWhale's Kanban board from its template, because the project had no AGENTS.md or CLAUDE.md.";
const START_MESSAGE = "Start the repository";
/** The first commit of a folder with files that the person let the board make a repository. */
const FILES_MESSAGE = "Start the repository with the files that were here";
/** How many of a folder's top-level names `inspect` gives, for the person to see what would be committed. */
export const SHOWN_ENTRIES = 10;
/** The most files `inspect` counts: a folder given by mistake (a home folder, `/`) is said as more, not walked whole. */
export const COUNTED_FILES = 1000;
/** The refusal of a folder with files and no repository, when the person has not said yes: it carries `ask: "make"`. */
const notRepository = (dir) => `${dir} holds files and is not a git repository. Make it one, or choose another folder.`;
/** The refusal of a repository with no commit whose files are in none, when the person has not said yes: `ask: "make"`. */
const noCommit = (dir) => `${dir} holds files that are in no commit. Make its first commit of them, or choose another folder.`;
/** The order of the names a person is shown: as a person reads them, whatever order the file system gives. */
const BY_NAME = new Intl.Collator("en", { numeric: true });
/** The engine's own folder in every folder a run works in (its tmp, its private home): never part of the project. */
const ENGINE_FOLDER = `${OWN_FOLDER}/`;
/** What a git folder holds while an operation is stopped half-way, and its name. */
const OPERATIONS = [
  ["MERGE_HEAD", "a merge"],
  ["CHERRY_PICK_HEAD", "a cherry-pick"],
  ["REVERT_HEAD", "a revert"],
  ["rebase-merge", "a rebase"],
  ["rebase-apply", "a rebase"],
  ["BISECT_LOG", "a bisect"],
];
/** The queue of each repository, by its real path, for every instance. */
const QUEUES = new Map();
/** The most paths an answer names of what a work folder holds uncommitted; its count says how many there are. */
export const NAMED_PATHS = 20;
/**
 * How each operation stopped half-way is undone, by the name `halfway` gives it: git's arguments. The board's tools
 * (board-tools.mjs) tell a team these same commands, so the two cannot differ.
 */
export const ABORTS = { "a merge": ["merge", "--abort"], "a cherry-pick": ["cherry-pick", "--abort"], "a revert": ["revert", "--abort"], "a rebase": ["rebase", "--abort"], "a bisect": ["bisect", "reset"] };

/** How long a board's setup command may run in a work folder before it is stopped: an install can take minutes. */
export const SETUP_TIMEOUT = 15 * 60 * 1000;
/** Where a work folder keeps the setup command that ran there, inside the engine's folder, which git does not list. */
const SETUP_MARK = join(OWN_FOLDER, "board-setup.json");
/** The most of a setup command's output kept for the log, its end; and how many of its last lines a failure names. */
const SETUP_OUTPUT = 256 * 1024;
const SETUP_LINES = 5;
/** How long a stopped setup's programs have to end after SIGTERM before they get SIGKILL. */
const KILL_GRACE = 5000;
/** A setup command gets a process group of its own, so that its time limit ends everything it started. */
const GROUPS = process.platform !== "win32";

/** A time limit as a person reads it. */
const duration = (ms) => (ms >= 60_000 && ms % 60_000 === 0 ? `${ms / 60_000} minutes` : `${ms / 1000} seconds`);

/** The process groups of the setup commands running now: ended with the server, so that none outlives it. */
const running = new Set();
let exitHook = false;
const killGroup = (pid, signal) => {
  try {
    if (GROUPS) process.kill(-pid, signal);
    else process.kill(pid, signal);
  } catch {
    // The group has ended already.
  }
};

/**
 * Run a command with a shell in `cwd`, with the server's environment, in a process group of its own, at most
 * `timeout` ms, or until `signal` aborts: then the whole group gets SIGTERM, then SIGKILL. A group still running when
 * the server's process exits gets SIGKILL. Answers `{ code, signal, timedOut, aborted, error, output }`, `output` the
 * end of what it printed, at most `SETUP_OUTPUT` characters, `signal` the one that ended the shell when it did not exit.
 */
function runShell(command, { cwd, timeout, signal = null }) {
  if (!exitHook) {
    exitHook = true;
    process.once("exit", () => {
      for (const pid of running) killGroup(pid, "SIGKILL");
    });
  }
  return new Promise((done) => {
    let output = "";
    let timedOut = false;
    let aborted = false;
    let finished = false;
    let child;
    try {
      child = spawn(command, { cwd, env: process.env, shell: true, stdio: ["ignore", "pipe", "pipe"], detached: GROUPS });
    } catch (error) {
      done({ code: null, signal: null, timedOut, aborted, error: error.message, output });
      return;
    }
    if (child.pid) running.add(child.pid);
    const kill = (sent) => {
      if (child.pid) killGroup(child.pid, sent);
      else child.kill(sent);
    };
    const keep = (chunk) => {
      output = (output + chunk.toString()).slice(-SETUP_OUTPUT);
    };
    const stop = () => {
      kill("SIGTERM");
      setTimeout(() => {
        kill("SIGKILL");
        running.delete(child.pid);
      }, KILL_GRACE).unref();
      // A program the command started may keep its output open: the answer does not wait for it.
      setTimeout(() => finish(null, null), 200).unref();
    };
    const timer = setTimeout(() => {
      timedOut = true;
      stop();
    }, timeout);
    const onAbort = () => {
      aborted = true;
      stop();
    };
    signal?.addEventListener("abort", onAbort, { once: true });
    const finish = (code, ended, error = null) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      // A group stopped by the board is forgotten once its SIGKILL is sent; one that ended by itself, now.
      if (!timedOut && !aborted) running.delete(child.pid);
      child.stdout?.destroy();
      child.stderr?.destroy();
      done({ code, signal: ended, timedOut, aborted, error, output });
    };
    child.stdout.on("data", keep);
    child.stderr.on("data", keep);
    child.once("error", (error) => finish(null, null, error.message));
    child.once("close", (code, ended) => finish(code, ended));
    if (signal?.aborted) onAbort();
  });
}

/**
 * A failure with a sentence that says what is wrong and what to do; public functions answer it as a value, with
 * `extra` (what can be asked) beside it.
 */
class WorkspaceError extends Error {
  constructor(message, extra = {}) {
    super(message);
    this.extra = extra;
  }
}
const fail = (message, extra) => {
  throw new WorkspaceError(message, extra);
};

const checkId = (id) => (typeof id === "string" && ID.test(id) ? id : fail(`${JSON.stringify(id)} is not a valid id for a branch or a folder: use letters, digits, "-", and "_".`));

/**
 * A ticket's branch: `kanban/<id>-<slug of the title>`, at most 98 characters, valid for git, never an option.
 * @param {{ id: string, title: string }} ticket
 * @returns {string}
 */
export function branchName(ticket) {
  checkTicket(ticket);
  return `${BRANCH_PREFIX}${ticket.id}-${slugOf(ticket.title ?? "")}`;
}

/** A ticket as this module needs it: an object with a valid id and a title that is text (or none). */
function checkTicket(ticket) {
  if (!ticket || typeof ticket !== "object") fail("A ticket is needed: an object with an id and a title.");
  checkId(ticket.id);
  if (ticket.title != null && typeof ticket.title !== "string") fail(`The title of the ticket ${ticket.id} is not text.`);
  return ticket;
}

const identityEnv = (author, committer = LITTLEWHALE) => ({ GIT_AUTHOR_NAME: author.name, GIT_AUTHOR_EMAIL: author.email, GIT_COMMITTER_NAME: committer.name, GIT_COMMITTER_EMAIL: committer.email });

/** The process's environment without git's own variables, which could point git at another repository. */
const withoutGit = () => Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_")));

/** The environment of every command: no configuration of the machine's or the user's, LittleWhale as the identity. */
const cleanEnv = (extra = {}) => ({ ...withoutGit(), GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_TERMINAL_PROMPT: "0", GIT_LITERAL_PATHSPECS: "1", LC_ALL: "C", ...identityEnv(LITTLEWHALE), ...extra });

/** Whether a path is a folder that exists. */
const isFolder = (path) => stat(path).then((found) => found.isDirectory(), () => false);

/**
 * Run git with an argument list, no shell, a timeout. A program that cannot be started in a folder that exists is a
 * git that is not there (`missing`); in a folder that does not exist, it is that folder. `timedOut` when git was
 * stopped at the timeout.
 * @param {string[]} args
 * @param {{ cwd: string, env: object, timeout: number }} options
 * @returns {Promise<{ code: number | null, stdout: string, stderr: string, missing?: true, timedOut?: true }>}
 */
export function runGit(args, { cwd, env, timeout }) {
  return new Promise((done) => {
    execFile("git", args, { cwd, env, timeout, killSignal: "SIGKILL", maxBuffer: GIT_OUTPUT_BYTES }, async (error, stdout, stderr) => {
      if (error?.code === "ENOENT") {
        done((await isFolder(cwd)) ? { code: null, missing: true, stdout: "", stderr: GIT_MISSING } : { code: null, stdout: "", stderr: `the folder ${cwd} does not exist` });
        return;
      }
      const code = error ? (typeof error.code === "number" ? error.code : null) : 0;
      const overflow = error?.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER";
      const timedOut = Boolean(error?.killed) && !overflow;
      const stopped = overflow ? `printed more than ${GIT_OUTPUT_BYTES / 1024 / 1024} MiB and was stopped` : timedOut ? `timed out after ${timeout} ms` : error?.message;
      const said = { code, stdout: String(stdout ?? ""), stderr: (!overflow && String(stderr ?? "")) || (error && code === null ? stopped : "") };
      done(timedOut ? { ...said, timedOut: true } : said);
    });
  });
}

/** A path's real form, or for a path that does not exist yet, its folder's real form and its name. */
async function real(path) {
  try {
    return await realpath(path);
  } catch {
    const parent = dirname(path);
    return parent === path ? path : join(await real(parent), basename(path));
  }
}

/** What a folder holds, the engine's folder left out, or null when it does not exist. */
const entriesOf = (folder) => readdir(folder).then(withoutEngine).catch((error) => (error.code === "ENOENT" ? null : error.code === "ENOTDIR" ? fail(`${folder} is a file, not a folder.`) : Promise.reject(error)));
const present = (path) => lstat(path).then(() => true, () => false);
/** Top-level names without the engine's folder, which is never part of the project. */
const withoutEngine = (names) => names.filter((name) => `${name}/` !== ENGINE_FOLDER);
/** A folder the server may not read, said so. */
const unreadable = (dir, error) => fail(`LittleWhale's server cannot read ${dir} (${error.code ?? error.message}); give the board a folder it may read.`);

/** The entries of a `git status --porcelain -z`, `{ code, path }`, a renamed or copied file under both names. */
function statusEntries(stdout) {
  const fields = stdout.split("\0");
  const entries = [];
  for (let index = 0; index < fields.length; index++) {
    const field = fields[index];
    if (field.length < 4) continue;
    const code = field.slice(0, 2);
    entries.push({ code, path: field.slice(3) });
    if (code[0] === "R" || code[0] === "C") entries.push({ code, path: fields[++index] });
  }
  return entries;
}
const statusPaths = (stdout) => statusEntries(stdout).map((entry) => entry.path);
const insideSentence = (dir, found) => `${dir} is inside the repository ${found}; give the board ${found} itself, or an empty folder.`;

/** A rules file's path, checked: relative, inside the directory, not in its git folder. */
function rulesPath(path) {
  const clean = typeof path === "string" && !isAbsolute(path) ? normalize(path) : "";
  if (!clean || clean.startsWith("..") || clean.split(sep).some((part) => part === ".git" || part === "..") || clean === ".") fail(`The rules file ${JSON.stringify(path)} cannot be written: give a path inside the directory, outside .git.`);
  return clean.split(sep).join("/");
}

/**
 * A board's workspaces.
 * @param {{ run?: typeof runGit, home: string, identity?: { name: string, email: string } | ((folder?: string) => Promise<{ name: string, email: string } | null>), timeout?: number }} input
 *   `run` runs git (injected so tests can fake it); `home` is LittleWhale's home; `identity` is the person's git
 *   identity, or how to read it (by default, `git config user.name` and `user.email` with the person's configuration).
 */
export function workspaces({ run = runGit, home, identity, timeout = GIT_TIMEOUT }) {
  const homeFolder = resolve(home);
  /** Where every board's work folders are, in its real form. */
  const boardsRoot = () => real(join(homeFolder, "boards"));

  /** Run git; a code outside `ok` is a failure with git's first line of error. */
  async function git(cwd, args, { env, ok = [0] } = {}) {
    const result = await run([...SETTINGS, ...args], { cwd, env: env ?? cleanEnv(), timeout });
    if (result.missing) fail(GIT_MISSING);
    if (!ok.includes(result.code)) {
      const said = (result.stderr || result.stdout).trim().split("\n")[0] || `exit code ${result.code}`;
      const lock = result.timedOut ? "; git was stopped and may have left a lock file (index.lock, or a ref's .lock) in the repository's .git folder: remove it once no git command runs there" : "";
      fail(`git ${args[0]} failed in ${cwd}: ${said}${lock}`);
    }
    return result;
  }

  /** One call at a time per repository, whatever its spelling; a sentence for every failure this module foresees. */
  function serial(folder, work, answer = (message) => ({ error: message })) {
    const mine = Promise.resolve()
      .then(() => (typeof folder === "string" && folder ? real(resolve(folder)) : fail("A folder is needed: the board's directory.")))
      .then((key) => {
        const before = QUEUES.get(key) ?? Promise.resolve();
        const done = before.then(work);
        const tail = done.catch(() => {});
        QUEUES.set(key, tail);
        tail.then(() => QUEUES.get(key) === tail && QUEUES.delete(key));
        return done;
      });
    return mine.catch((error) => (error instanceof WorkspaceError ? answer(error.message, error.extra) : Promise.reject(error)));
  }

  /** The repository's top folder: `folder` itself, which must be one. */
  async function top(folder) {
    const dir = await real(resolve(folder));
    const result = await git(dir, ["rev-parse", "--show-toplevel"], { ok: [0, 128] }).catch((error) => (error.message === GIT_MISSING ? Promise.reject(error) : { code: 128 }));
    if (result.code !== 0) fail(`${dir} is not a git repository; the board prepares it first.`);
    const found = await real(result.stdout.trim());
    if (found !== dir) fail(insideSentence(dir, found));
    return dir;
  }

  /** The commit a branch names, or null. */
  async function sha(dir, branch) {
    if (typeof branch !== "string" || !branch || branch.startsWith("-") || /[\0\s]/.test(branch)) fail(`${JSON.stringify(branch)} is not a branch name.`);
    const result = await git(dir, ["rev-parse", "--verify", "--quiet", `refs/heads/${branch}^{commit}`], { ok: [0, 1, 128] });
    return result.code === 0 ? result.stdout.trim() : null;
  }
  const need = async (dir, branch) => (await sha(dir, branch)) ?? fail(`The branch ${branch} does not exist.`);
  const ancestor = async (dir, a, b) => (await git(dir, ["merge-base", "--is-ancestor", a, b], { ok: [0, 1] })).code === 0;

  /**
   * The worktrees, the main one first: `{ path, branch }`, `path` real. A board's worktree whose folder is gone is
   * removed from git's records first; a stale record of the person's own (a disk not mounted) is left as it is.
   */
  async function worktrees(dir) {
    const { stdout } = await git(dir, ["worktree", "list", "--porcelain", "-z"]);
    const list = [];
    let current = null;
    for (const field of stdout.split("\0")) {
      if (!field) {
        if (current) list.push(current);
        current = null;
      } else if (field.startsWith("worktree ")) current = { path: await real(field.slice(9)), recorded: field.slice(9), branch: null, prunable: false };
      else if (field.startsWith("branch refs/heads/") && current) current.branch = field.slice(18);
      else if (field.startsWith("prunable") && current) current.prunable = true;
    }
    if (current) list.push(current);
    const boards = (await boardsRoot()) + sep;
    const kept = [];
    for (const item of list) {
      if (item.prunable && item !== list[0] && item.path.startsWith(boards)) await git(dir, ["worktree", "remove", "--", item.recorded]);
      else kept.push({ path: item.path, branch: item.branch });
    }
    return kept;
  }

  /**
   * A ticket's work folder, `<home>/boards/<board>/work/<ticket>`.
   * @param {string} boardId
   * @param {string} ticketId
   * @returns {string}
   */
  const workFolder = (boardId, ticketId) => join(homeFolder, "boards", checkId(boardId), "work", checkId(ticketId));

  /** Add a worktree on an existing branch at the ticket's work folder, which must be free. */
  async function addWorktree(dir, target, branch) {
    const entries = await entriesOf(target);
    if (entries?.length) fail(`${target} exists and is not the ticket's worktree; move it away and open the ticket again.`);
    await mkdir(dirname(target), { recursive: true });
    await git(dir, ["worktree", "add", "--quiet", "--", target, branch]);
  }

  /** What git lists as not committed, ignored files and the engine's folder left out. */
  const pendingIn = async (dir) => statusEntries((await git(dir, ["status", "--porcelain", "-z", "--untracked-files=all"])).stdout).filter((entry) => !entry.path.startsWith(ENGINE_FOLDER));

  /** Whether a repository has no commit yet and holds nothing but rules files with the template's text. */
  async function onlyRulesBegun(dir, base, files) {
    if (await sha(dir, base)) return false;
    for (const entry of await pendingIn(dir)) {
      const file = files.find((item) => item.path === entry.path);
      if (!file || (await readFile(join(dir, file.path), "utf8").catch(() => null)) !== file.text) return false;
    }
    return true;
  }

  /** The nearest folder that exists at or above a path, for a git command that must run somewhere. */
  async function nearestFolder(path) {
    const up = dirname(path);
    return (await isFolder(path)) || up === path ? path : nearestFolder(up);
  }

  /**
   * How many files a folder holds, in every subfolder it may read, as `{ count }`, or `{ count: COUNTED_FILES, more:
   * true }` past that many. The engine's folder and git folders are left out: neither is committed as files.
   */
  async function countFiles(dir) {
    let count = 0;
    const folders = [dir];
    while (folders.length) {
      const folder = folders.pop();
      for (const entry of await readdir(folder, { withFileTypes: true }).catch(() => [])) {
        if (entry.name === ".git" || (folder === dir && `${entry.name}/` === ENGINE_FOLDER)) continue;
        if (entry.isDirectory()) folders.push(join(folder, entry.name));
        else if (++count > COUNTED_FILES) return { count: COUNTED_FILES, more: true };
      }
    }
    return { count };
  }

  /** A folder's answer as `files`: how many it holds, and its first top-level names. */
  const filesOf = async (dir, names) => ({ kind: "files", ...(await countFiles(dir)), entries: [...names].sort(BY_NAME.compare).slice(0, SHOWN_ENTRIES) });

  /** The rules files a .gitignore of the project leaves out: the board does not write them. */
  async function ignoredOf(dir, files) {
    if (!files.length) return [];
    // check-ignore takes no literal pathspecs; the rules paths are checked by rulesPath, and give no magic.
    const result = await git(dir, ["check-ignore", "--", ...files.map((file) => file.path)], { ok: [0, 1], env: cleanEnv({ GIT_LITERAL_PATHSPECS: "0" }) });
    const said = new Set(result.stdout.split("\n"));
    return files.map((file) => file.path).filter((path) => said.has(path));
  }

  /**
   * What a folder is, changing nothing: `{ kind }`, one of `no-git` (the program is not there, whatever the folder),
   * `missing`, `file`, `empty`, `files` (files in no commit: a folder that is no repository, or a repository with no
   * commit whose files are not only `rules` of the template's text; with `count`, its files in every subfolder, `more`
   * past `COUNTED_FILES`, and `entries`, its first `SHOWN_ENTRIES` top-level names), `inside` (a folder inside another
   * repository), `detached` (a repository whose HEAD is detached), or `repository`. The engine's folder is neither
   * counted nor named, and a folder that holds only it is empty.
   */
  async function inspect(folder, { rules = [] } = {}) {
    const dir = resolve(folder);
    const files = rules.map((rule) => ({ path: rulesPath(rule.path), text: String(rule.text) }));
    const found = await stat(dir).catch((error) => (error.code === "ENOENT" || error.code === "ENOTDIR" ? null : unreadable(dir, error)));
    if ((await run(["--version"], { cwd: await nearestFolder(dir), env: cleanEnv(), timeout })).missing) return { kind: "no-git" };
    if (!found) return { kind: "missing" };
    if (!found.isDirectory()) return { kind: "file" };
    const names = withoutEngine(await readdir(dir).catch((error) => unreadable(dir, error)));
    if (!names.length) return { kind: "empty" };
    const result = await git(dir, ["rev-parse", "--show-toplevel"], { ok: [0, 128] });
    if (result.code !== 0) return filesOf(dir, names);
    if ((await real(result.stdout.trim())) !== (await real(dir))) return { kind: "inside" };
    const head = await git(dir, ["symbolic-ref", "--quiet", "--short", "HEAD"], { ok: [0, 1, 128] });
    if (head.code !== 0) return { kind: "detached" };
    const base = head.stdout.trim();
    if (!(await sha(dir, base)) && !(files.length && (await onlyRulesBegun(dir, base, files))) && (await pendingIn(dir)).length) return filesOf(dir, names.filter((name) => name !== ".git"));
    return { kind: "repository" };
  }

  async function prepare(folder, { rules = [], make = false } = {}) {
    const dir = resolve(folder);
    let files = rules.map((rule) => ({ path: rulesPath(rule.path), text: String(rule.text) }));
    const entries = await entriesOf(dir);
    let initialized = false;
    // A repository made of nothing: its first commit is the rules.
    let fresh = false;
    if (!entries?.length) {
      await mkdir(dir, { recursive: true });
      await git(dir, ["init", "--quiet", `--initial-branch=${DEFAULT_BRANCH}`]);
      initialized = fresh = true;
    } else {
      const result = await git(dir, ["rev-parse", "--show-toplevel"], { ok: [0, 128] });
      if (result.code !== 0) {
        // A folder with files is the person's work: made a repository only when the person said yes.
        if (!make) fail(notRepository(dir), { ask: "make" });
        await git(dir, ["init", "--quiet", `--initial-branch=${DEFAULT_BRANCH}`]);
        initialized = true;
      } else {
        const found = await real(result.stdout.trim());
        if (found !== (await real(dir))) fail(insideSentence(dir, found));
      }
    }
    const head = await git(dir, ["symbolic-ref", "--quiet", "--short", "HEAD"], { ok: [0, 1, 128] });
    if (head.code !== 0) fail(`${dir} has no branch checked out (its HEAD is detached); check out the branch the board should work from.`);
    const base = head.stdout.trim();
    // Files in no commit are the person's work, whoever ran git init: committed only when the person said yes.
    const unborn = !fresh && !(await sha(dir, base)) && !(files.length && (await onlyRulesBegun(dir, base, files)));
    const pending = unborn ? await pendingIn(dir) : [];
    if (pending.length && !make) fail(noCommit(dir), { ask: "make" });
    await excludeEngineFolder(dir);
    if (pending.length) {
      // The person's files as they were, first and alone: what a .gitignore leaves out, and the engine's folder, stay
      // out of it.
      await git(dir, ["add", "--all"]);
      const who = await person(dir);
      await git(dir, ["commit", "--quiet", "-m", FILES_MESSAGE], { env: cleanEnv(identityEnv(who?.name && who?.email ? who : LITTLEWHALE)) });
    }
    // Rules files the project's .gitignore leaves out are not written: they could not be committed.
    const ignored = await ignoredOf(dir, files);
    const left = ignored.length ? `${ignored.join(", ")} ${ignored.length === 1 ? "is" : "are"} left out by the project's .gitignore; the board did not write ${ignored.length === 1 ? "it" : "them"}.` : null;
    files = files.filter((file) => !ignored.includes(file.path));
    if (files.length && (fresh || (await onlyRulesBegun(dir, base, files)))) {
      // A repository the board just made holds nothing to keep apart: its first commit is the rules. So does one it
      // made and left with no commit, holding only rules files of the template's text (a stop between the two).
      for (const file of files) {
        await mkdir(dirname(join(dir, file.path)), { recursive: true });
        await writeFile(join(dir, file.path), file.text);
      }
      await git(dir, ["add", "--", ...files.map((file) => file.path)]);
      await git(dir, ["commit", "--quiet", "-m", RULES_MESSAGE]);
      return { base, created: files.map((file) => file.path), initialized, note: left };
    }
    if (!(await sha(dir, base))) {
      // No commit yet: an empty one, made without the index, so nothing the person staged is committed.
      const tree = (await git(dir, ["hash-object", "-t", "tree", "-w", "--", "/dev/null"])).stdout.trim();
      const commit = (await git(dir, ["commit-tree", tree, "-m", START_MESSAGE])).stdout.trim();
      await git(dir, ["update-ref", `refs/heads/${base}`, commit, ""]);
    }
    const answer = { base, created: [], initialized, note: null };
    // The project has rules when its last commit holds an instruction file, whatever the working tree holds.
    const committed = (await git(dir, ["ls-tree", "--name-only", "-z", "HEAD", "--", ...INSTRUCTION_FILES])).stdout.split("\0").filter(Boolean);
    if (committed.length) return answer;
    if (!files.length) return { ...answer, note: left };
    // A rules file new to the repository whose text is the template's was written by a prepare that did not finish.
    const changes = statusEntries((await git(dir, ["status", "--porcelain", "-z", "--untracked-files=all", "--", ...files.map((file) => file.path)])).stdout);
    const resumed = new Set();
    for (const entry of changes) {
      const file = files.find((item) => item.path === entry.path);
      if (file && (entry.code === "??" || entry.code === "A ") && (await readFile(join(dir, file.path), "utf8").catch(() => null)) === file.text) resumed.add(file.path);
    }
    const dirty = [...new Set(changes.map((entry) => entry.path).filter((path) => !resumed.has(path)))];
    if (dirty.length) return { ...answer, note: `Nothing was written: ${dirty.join(", ")} ${dirty.length === 1 ? "has" : "have"} uncommitted changes in ${dir}. Commit or discard them, and the board writes its rules the next time.` };
    const uncommitted = [];
    for (const name of INSTRUCTION_FILES) if (!resumed.has(name) && (await present(join(dir, name)))) uncommitted.push(name);
    if (uncommitted.length) return { ...answer, note: `${uncommitted.join(" and ")} ${uncommitted.length === 1 ? "is" : "are"} in ${dir} but not committed; the board leaves the project's rules as they are.` };
    const kept = [];
    for (const file of files) {
      if (resumed.has(file.path)) {
        answer.created.push(file.path);
        continue;
      }
      if (await present(join(dir, file.path))) {
        kept.push(file.path);
        continue;
      }
      await mkdir(dirname(join(dir, file.path)), { recursive: true });
      await writeFile(join(dir, file.path), file.text);
      answer.created.push(file.path);
    }
    if (kept.length) answer.note = `${kept.join(", ")} ${kept.length === 1 ? "was" : "were"} kept as ${kept.length === 1 ? "it is" : "they are"}; the board wrote only what was missing.`;
    if (left) answer.note = answer.note ? `${answer.note} ${left}` : left;
    if (answer.created.length) {
      await git(dir, ["add", "--", ...answer.created]);
      await git(dir, ["commit", "--quiet", "--only", "-m", RULES_MESSAGE, "--", ...answer.created]);
    }
    return answer;
  }

  /**
   * Leave the engine's folder out of git's view in the repository and every worktree of it: `.littlewhale/` in the
   * repository's own exclude file (`info/exclude` of its common git folder), written once. A run makes it in the
   * folder it works in, and it must neither show as a change nor be committed.
   */
  async function excludeEngineFolder(dir) {
    const common = resolve(dir, (await git(dir, ["rev-parse", "--git-common-dir"])).stdout.trim());
    const file = join(common, "info", "exclude");
    const text = await readFile(file, "utf8").catch((error) => (error.code === "ENOENT" ? "" : Promise.reject(error)));
    if (text.split("\n").includes(ENGINE_FOLDER)) return;
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, `${text}${text && !text.endsWith("\n") ? "\n" : ""}${ENGINE_FOLDER}\n`);
  }

  /** The ticket's branch: its recorded one when it is one of its own, else the name made from it. */
  const ownBranch = (ticket) => (typeof ticket.branch === "string" && ticket.branch.startsWith(`${BRANCH_PREFIX}${checkId(ticket.id)}-`) && /^[A-Za-z0-9/_-]+$/.test(ticket.branch) ? ticket.branch : branchName(ticket));

  /** Make `branch` from `parentBranch` (the checked-out branch when null) unless it exists. */
  async function cut(dir, branch, parentBranch) {
    if (await sha(dir, branch)) return;
    const from = parentBranch ?? (await git(dir, ["symbolic-ref", "--quiet", "--short", "HEAD"])).stdout.trim();
    const start = (await sha(dir, from)) ?? fail(`The branch ${from} to start ${branch} from does not exist.`);
    // An empty old value: the branch must not exist. Lost to a caller that made it meanwhile, it is used as it is.
    const made = await git(dir, ["update-ref", `refs/heads/${branch}`, start, ""], { ok: [0, 1, 128] });
    if (made.code !== 0 && !(await sha(dir, branch))) fail(`git update-ref failed in ${dir}: ${(made.stderr || made.stdout).trim().split("\n")[0]}`);
  }

  /** A ticket's branch with no worktree (a story's, worked in the directory itself): made when missing. */
  async function branchOnly(folder, { ticket, parentBranch = null }) {
    checkTicket(ticket);
    const dir = await top(folder);
    const branch = ownBranch(ticket);
    await cut(dir, branch, parentBranch);
    return { branch };
  }

  async function open(folder, { boardId, ticket, parentBranch = null }) {
    checkTicket(ticket);
    const dir = await top(folder);
    const branch = ownBranch(ticket);
    const target = workFolder(boardId, ticket.id);
    const path = await real(target);
    const list = await worktrees(dir);
    const here = list.find((item) => item.path === path);
    if (here) return here.branch === branch ? { branch, folder: target } : fail(`${target} holds a worktree on ${here.branch ?? "a detached HEAD"}, not on ${branch}; close the ticket's work first.`);
    const elsewhere = list.find((item) => item.branch === branch);
    if (elsewhere) fail(`The branch ${branch} is checked out in ${elsewhere.path}; a branch can be worked on in one folder only. Close that work first.`);
    await cut(dir, branch, parentBranch);
    await addWorktree(dir, target, branch);
    return { branch, folder: target };
  }

  /** What is stopped half-way in a worktree: a merge, a cherry-pick, a revert, a rebase, a bisect, conflicts. */
  async function halfway(folder) {
    const gitDir = (await git(folder, ["rev-parse", "--absolute-git-dir"])).stdout.trim();
    const found = [];
    for (const [name, what] of OPERATIONS) if (!found.includes(what) && (await present(join(gitDir, name)))) found.push(what);
    if (!found.length && (await git(folder, ["ls-files", "--unmerged", "-z"])).stdout) found.push("a conflict");
    return found;
  }

  /** What a work folder holds uncommitted: `{ files, count, halfway }`, ignored files left out, renames under both names. */
  async function changesIn(folder) {
    const paths = [...new Set(statusPaths((await git(folder, ["status", "--porcelain", "-z", "--untracked-files=all"])).stdout))];
    return { files: paths.slice(0, NAMED_PATHS), count: paths.length, halfway: await halfway(folder) };
  }

  /**
   * Throw away what a work folder holds uncommitted: an operation stopped half-way aborted, tracked files as their
   * commit has them, untracked files removed (ignored ones, the engine's folder among them, stay). Commits stay.
   * Answers `{ discarded: { files, count }, halfway }`, as `changesIn` saw them before.
   */
  async function discardIn(folder) {
    const found = await changesIn(folder);
    for (const what of found.halfway) if (ABORTS[what]) await git(folder, ABORTS[what], { ok: [0, 1, 128] });
    if (found.count || found.halfway.length) {
      await git(folder, ["reset", "--hard", "--quiet", "HEAD"]);
      await git(folder, ["clean", "-f", "-f", "-d", "--quiet"]);
    }
    return { discarded: { files: found.files, count: found.count }, halfway: found.halfway };
  }

  /** A board's work folder, `<home>/boards/<board>/work/<ticket>`, given by any spelling, as its real path; else a failure. */
  async function boardWork(folder) {
    const path = typeof folder === "string" && folder ? await real(resolve(folder)) : fail("A folder is needed: a board's work folder.");
    const parts = path.startsWith((await boardsRoot()) + sep) ? path.slice((await boardsRoot()).length + 1).split(sep) : [];
    if (parts.length !== 3 || parts[1] !== "work") fail(`${path} is not a board's work folder; the board discards nothing anywhere else.`);
    return path;
  }

  /** Close without the queue, for `close` and `sweep`: what the worktree holds uncommitted is discarded, and said. */
  async function closeIn(dir, { boardId, ticketId, keepBranch = true }) {
    const target = workFolder(boardId, ticketId);
    const path = await real(target);
    const here = (await worktrees(dir)).find((item) => item.path === path);
    const answer = { removed: false, branch: here?.branch ?? null, deleted: [], discarded: { files: [], count: 0 } };
    if (here) {
      answer.discarded = (await discardIn(target)).discarded;
      // Forced: what is left after the discard (a nested repository's files, say) goes with the folder.
      await git(dir, ["worktree", "remove", "--force", "--", target]);
      answer.removed = true;
    }
    if (keepBranch === false) {
      const own = `${BRANCH_PREFIX}${checkId(ticketId)}-`;
      const listed = (await git(dir, ["for-each-ref", "--format=%(refname:short)", `refs/heads/${own}*`])).stdout.split("\n").filter(Boolean);
      for (const branch of new Set([...(here?.branch?.startsWith(own) ? [here.branch] : []), ...listed.filter((name) => name.startsWith(own))])) {
        if ((await worktrees(dir)).some((item) => item.branch === branch)) continue;
        await git(dir, ["update-ref", "-d", `refs/heads/${branch}`, await need(dir, branch)]);
        answer.deleted.push(branch);
      }
    }
    return answer;
  }

  async function sweep(folder, { boardId, openTickets = [] }) {
    const dir = await top(folder);
    const open = new Set(openTickets.map((ticket) => (typeof ticket === "string" ? ticket : ticket.id)));
    const work = await real(join(homeFolder, "boards", checkId(boardId), "work"));
    const answer = { closed: [], errors: [], discarded: {} };
    for (const item of await worktrees(dir)) {
      const ticketId = basename(item.path);
      if (dirname(item.path) !== work || open.has(ticketId) || !ID.test(ticketId)) continue;
      try {
        const closed = await closeIn(dir, { boardId, ticketId });
        answer.closed.push(ticketId);
        if (closed.discarded.count) answer.discarded[ticketId] = closed.discarded;
      } catch (error) {
        if (!(error instanceof WorkspaceError)) throw error;
        answer.errors.push({ ticketId, error: error.message });
      }
    }
    return answer;
  }

  async function fastForward(folder, { branch, into, allowWorktree = false }) {
    const dir = await top(folder);
    const refuse = (reason) => ({ merged: false, reason });
    let from, to;
    try {
      from = await need(dir, branch);
      to = await need(dir, into);
    } catch (error) {
      if (error instanceof WorkspaceError) return refuse(error.message);
      throw error;
    }
    if (await ancestor(dir, from, to)) return { merged: true, head: to };
    if (!(await ancestor(dir, to, from))) return refuse(`${into} has commits that ${branch} does not have, so it cannot take ${branch} as a fast-forward; the merge needs a merger.`);
    const list = await worktrees(dir);
    const holder = list.find((item) => item.branch === into);
    if (holder && holder !== list[0] && holder.path.startsWith((await boardsRoot()) + sep) && !allowWorktree) {
      return refuse(`${into} is checked out in ${holder.path}, a board's work folder where a run may be at work; the fast-forward waits until that work is closed, or until the caller says the run there has stopped (allowWorktree).`);
    }
    if (!holder) {
      // Nobody has it checked out: the ref moves only if it still names the commit checked above.
      await git(dir, ["update-ref", `refs/heads/${into}`, from, to]);
      return { merged: true, head: from };
    }
    const changed = new Set((await git(dir, ["diff", "--no-ext-diff", "--no-renames", "--name-only", "-z", to, from])).stdout.split("\0").filter(Boolean));
    const touched = statusPaths((await git(holder.path, ["status", "--porcelain", "-z", "--untracked-files=all"])).stdout).filter((path) => changed.has(path));
    // Marked `dirty`: the person's work is in the way, so the merge waits for them, not for a merger.
    if (touched.length) return { ...refuse(`${holder.path} has uncommitted changes to ${[...new Set(touched)].join(", ")} that the merge of ${branch} would touch; commit or discard them, and the merge is tried again.`), dirty: true };
    const merged = await git(holder.path, ["merge", "--ff-only", "--quiet", "--no-edit", from], { ok: [0, 1, 128] });
    if (merged.code !== 0) return refuse(`git could not fast-forward ${into} to ${branch}: ${(merged.stderr || merged.stdout).trim().split("\n")[0]}`);
    return { merged: true, head: from };
  }

  /**
   * A ticket's branch brought up to date with the branch it was cut from (`parentBranch`), in its work folder, before
   * a call works there: moved forward when it has no commit of its own beyond that branch; else that branch merged in,
   * with a merge commit by LittleWhale, when it merges cleanly, the merge taken back whole when it does not. A folder
   * that holds changes not committed gets a forward only (git refuses one that would touch them), and one with an
   * operation left half way gets nothing. Only a board's work folder is changed, never the person's directory.
   * Answers `{ updated }`: "forward", "merged", "conflict" (taken back), "held" (changes or an operation in the way),
   * or null (up to date, or no work folder of the board's holds the branch); or `{ error }`.
   */
  async function update(folder, { boardId, ticket, parentBranch }) {
    checkTicket(ticket);
    const dir = await top(folder);
    const branch = ownBranch(ticket);
    const from = await need(dir, parentBranch);
    const tip = await need(dir, branch);
    if (await ancestor(dir, from, tip)) return { updated: null };
    const path = await real(workFolder(boardId, ticket.id));
    const holder = (await worktrees(dir)).find((item) => item.branch === branch);
    if (!holder || holder.path !== path) return { updated: null };
    const work = workFolder(boardId, ticket.id);
    if ((await halfway(work)).length) return { updated: "held" };
    if (await ancestor(dir, tip, from)) {
      const moved = await git(work, ["merge", "--ff-only", "--quiet", from], { ok: [0, 1, 128] });
      return { updated: moved.code === 0 ? "forward" : "held" };
    }
    if ((await changesIn(work)).count) return { updated: "held" };
    const message = `Merge ${parentBranch} into ${branch}\n\nMade by LittleWhale's Kanban board before a call on ${ticket.id}, so that the call works on everything merged into ${parentBranch} so far.`;
    const merged = await git(work, ["merge", "--no-ff", "--no-edit", "--quiet", "-m", message, from], { ok: [0, 1, 128] });
    if (merged.code === 0) return { updated: "merged" };
    // Not clean: taken back whole, as it was.
    await git(work, ["merge", "--abort"], { ok: [0, 1, 128] });
    if ((await sha(dir, branch)) !== tip || (await halfway(work)).length || (await changesIn(work)).count) {
      await git(work, ["reset", "--hard", "--quiet", tip]);
      await git(work, ["clean", "-f", "-f", "-d", "--quiet"]);
    }
    return { updated: "conflict" };
  }

  async function mergeFolder(folder, { boardId, ticketId, into, holder: shared = null }) {
    const dir = await top(folder);
    await need(dir, into);
    const list = await worktrees(dir);
    const target = workFolder(boardId, ticketId);
    const path = await real(target);
    const holder = list.find((item) => item.branch === into);
    if (holder === list[0]) return { folder: dir, branch: into, worktree: false };
    // The caller names the worktree that holds the branch (a task's, for the merge of a ticket under it) when no run
    // is at work there: the merger works in it.
    if (holder && shared && holder.path === (await real(shared))) return { folder: shared, branch: into, worktree: true };
    if (holder) return holder.path === path ? { folder: target, branch: into, worktree: true } : fail(`${into} is checked out in ${holder.path}, where other work is under way; the merge waits until that work is closed.`);
    const here = list.find((item) => item.path === path);
    if (here) fail(`${target} holds a worktree on ${here.branch ?? "a detached HEAD"}, not on ${into}; close the ticket's work first.`);
    await addWorktree(dir, target, into);
    return { folder: target, branch: into, worktree: true, made: true };
  }

  async function state(folder, { branch, into }) {
    const dir = await top(folder);
    const from = await need(dir, branch);
    const to = await need(dir, into);
    const [behind, ahead] = (await git(dir, ["rev-list", "--left-right", "--count", `${to}...${from}`])).stdout.trim().split(/\s+/).map(Number);
    const files = (await git(dir, ["diff", "--no-ext-diff", "--name-only", "-z", `${to}...${from}`])).stdout.split("\0").filter(Boolean);
    return { merged: await ancestor(dir, from, to), ahead, behind, files };
  }

  /** The person's identity: given, or as git takes it: its author variables, else the person's own configuration. */
  async function person(folder) {
    if (typeof identity === "function") return identity(folder);
    if (identity) return identity;
    if (process.env.GIT_AUTHOR_NAME && process.env.GIT_AUTHOR_EMAIL) return { name: process.env.GIT_AUTHOR_NAME, email: process.env.GIT_AUTHOR_EMAIL };
    const env = { ...withoutGit(), GIT_TERMINAL_PROMPT: "0", LC_ALL: "C" };
    for (const name of ["GIT_CONFIG_GLOBAL", "GIT_CONFIG_NOSYSTEM"]) if (process.env[name] !== undefined) env[name] = process.env[name];
    const read = async (key) => (await run(["config", "--get", key], { cwd: folder ?? homeFolder, env, timeout })).stdout?.trim() || null;
    const [name, email] = [await read("user.name"), await read("user.email")];
    return name && email ? { name, email } : null;
  }

  /**
   * Who authors the commits of a story's work: the person, with LittleWhale's trailer, when the person created the
   * story (`"human"` or an actor of kind `human`); LittleWhale alone when a team did. LittleWhale commits.
   */
  async function authorFor(storyCreator, { folder } = {}) {
    const human = storyCreator === "human" || storyCreator?.kind === "human";
    const alone = (note = null) => ({ author: LITTLEWHALE, trailer: "", env: identityEnv(LITTLEWHALE), note });
    if (!human) return alone();
    const who = await person(folder);
    if (!who?.name || !who?.email) return alone("No git identity (user.name and user.email) is configured, so LittleWhale is the author of the story's commits.");
    return { author: { name: who.name, email: who.email }, trailer: TRAILER, env: identityEnv(who), note: null };
  }

  /**
   * A board's setup command (`source.setup`, the person's own) run once in a board's work folder, before a call works
   * there: with a shell, the folder as its working directory, at most `timeout` ms, as the server runs, outside every
   * sandbox, stopped at once when `signal` aborts (the board was stopped, paused, or deleted meanwhile). The command
   * that succeeded is kept in the folder's `.littlewhale/`, so that it is not run again there; a failed one is run
   * again the next time. A command that succeeds but leaves changes git lists (a tracked file rewritten, a file the
   * project does not ignore) fails: a team would be refused its own work for them, and a check could not be told
   * apart from them; what it left is undone when the folder was clean before it. Answers `{ ran: false }` (an empty
   * command, or one that ran already), `{ ran: false, aborted: true }` (aborted before it began), `{ ran: true,
   * output }`, or `{ ran: true, error, code, signal, timedOut, aborted, output }`, `error` a sentence with the
   * command, how it ended, and its last lines (or the changes it left).
   */
  async function setup(folder, { command, timeout: limit = SETUP_TIMEOUT, signal = null }) {
    const given = typeof command === "string" ? command.trim() : "";
    if (!given) return { ran: false };
    const path = await boardWork(folder);
    const mark = join(path, SETUP_MARK);
    const kept = await readFile(mark, "utf8").then((text) => JSON.parse(text)?.command ?? null, () => null);
    if (kept === given) return { ran: false };
    if (signal?.aborted) return { ran: false, aborted: true };
    // What git lists there, queued with the folder's other git work; null when git could not say.
    const look = async () => {
      const found = await serial(path, () => changesIn(path));
      return found.error ? null : found;
    };
    const before = await look();
    const result = await runShell(given, { cwd: path, timeout: limit, signal });
    const ended = { code: result.code, signal: result.signal, timedOut: result.timedOut, aborted: result.aborted, output: result.output };
    if (result.code === 0 && !result.timedOut && !result.aborted) {
      const after = before ? await look() : null;
      const left = after ? after.files.filter((file) => !before.files.includes(file)) : [];
      if (after && (after.count > before.count || left.length)) {
        if (!before.count && !before.halfway.length) await serial(path, () => discardIn(path));
        const named = left.length ? left : after.files;
        return { ran: true, ...ended, error: `The setup command ${JSON.stringify(given)} left changes that git lists in the work folder: ${named.join(", ")}. Make it change no file of the project, or list what it makes in the project's .gitignore; the board commits none of it.` };
      }
      makeOwnFolder(path);
      await writeFile(mark, `${JSON.stringify({ command: given })}\n`);
      return { ran: true, output: result.output };
    }
    if (result.aborted) return { ran: true, ...ended, error: `The setup command ${JSON.stringify(given)} was stopped by the board before it ended.` };
    const lines = result.output.trimEnd().split("\n").slice(-SETUP_LINES).join("\n").trim();
    const what = result.timedOut
      ? `ran out of its time limit (${duration(limit)}) and was stopped`
      : result.error ? `could not start: ${result.error}` : result.code === null && result.signal ? `was stopped by ${result.signal}` : `ended with exit code ${result.code}`;
    const error = `The setup command ${JSON.stringify(given)} ${what}.${lines ? ` Its last lines: ${lines}` : " It printed nothing."}`;
    return { ran: true, ...ended, error };
  }

  return {
    run,
    workFolder,
    setup: (folder, options) => setup(folder, options ?? {}).catch((error) => (error instanceof WorkspaceError ? { ran: false, error: error.message } : Promise.reject(error))),
    branchName,
    inspect: (folder, options) => serial(folder, () => inspect(folder, options ?? {})),
    prepare: (folder, options) => serial(folder, () => prepare(folder, options), (refusal, extra) => ({ refusal, ...extra })),
    branch: (folder, options) => serial(folder, () => branchOnly(folder, options ?? {})),
    open: (folder, options) => serial(folder, () => open(folder, options)),
    close: (folder, options) => serial(folder, async () => closeIn(await top(folder), options)),
    uncommitted: (folder) => serial(folder, () => changesIn(resolve(folder))),
    discard: (folder) => serial(folder, async () => discardIn(await boardWork(folder))),
    exists: (folder) => (typeof folder === "string" && folder ? present(folder) : Promise.resolve(false)),
    sweep: (folder, options) => serial(folder, () => sweep(folder, options)),
    fastForward: (folder, options) => serial(folder, () => fastForward(folder, options), (reason) => ({ merged: false, reason })),
    update: (folder, options) => serial(folder, () => update(folder, options ?? {})),
    mergeFolder: (folder, options) => serial(folder, () => mergeFolder(folder, options)),
    state: (folder, options) => serial(folder, () => state(folder, options)),
    authorFor,
  };
}
