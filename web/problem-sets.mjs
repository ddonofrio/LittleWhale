// Problem sets, the problems Agent training runs an agent on: LittleWhale's under the repository's
// problem-sets/littlewhale/, a person's under the home's problem-sets/, one directory each, with the structure
// problem-sets/README.md documents. A set that does not read is still listed, with the first problem found in it, so
// that a person sees what to repair.
import { readdir, readFile, stat } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import { SOURCE_ROOT } from "./builtins.mjs";
import { ACTIONS } from "./public/board.js";

/** Where a problem stands in a training: trained on, kept aside from the adjuster, or not used. */
export const SIDES = ["train", "aside", "out"];

const FOLDER_NAME = /^(?!\.{1,2}$)[^/\\]+$/;

/**
 * Every problem set, LittleWhale's first, then the person's, each in folder-name order:
 * `{slug, name, kind, arrives, builtin, folder, problems: [{dir, name, side, title}], problem}`. `slug` is the set's
 * folder name, `folder` its absolute directory, `problem` null or the first problem found, as a sentence. A set that
 * does not read keeps what was read before its problem; its `name` is its folder name when set.json gives none.
 */
export async function listProblemSets(home, root = SOURCE_ROOT) {
  const builtin = await setsIn(join(root, "problem-sets", "littlewhale"), true);
  const taken = new Set(builtin.map(({ slug }) => slug));
  const own = (await setsIn(join(home, "problem-sets"), false)).map((set) =>
    taken.has(set.slug) && !set.problem ? { ...set, problem: `${set.slug} is the name of one of LittleWhale's sets: rename the folder` } : set,
  );
  return [...builtin, ...own].map(({ problems, ...set }) => ({ ...set, problems: problems.map(({ dir, name, side, title }) => ({ dir, name, side, title })) }));
}

/**
 * One set by its slug, LittleWhale's before the person's, with each problem's `text` (problem.md after its title line),
 * `folder` (the absolute directory the work starts from, null when it has none), `files` (that directory's files,
 * relative and sorted) and `before` (what happened on its board before the team is called, from `before.json`, for a
 * problem that is a moment of the board; none for one that is a ticket). Null when no set has that slug.
 */
export async function readProblemSet(home, slug, root = SOURCE_ROOT) {
  if (!FOLDER_NAME.test(slug)) return null;
  for (const [base, builtin] of [
    [join(root, "problem-sets", "littlewhale"), true],
    [join(home, "problem-sets"), false],
  ]) {
    const folder = join(base, slug);
    if (await isDirectory(folder)) return { slug, builtin, ...(await readSetFolder(folder)) };
  }
  return null;
}

/** The set in one directory: `{name, kind, arrives, folder, problems, problem}`, its problems as readProblemSet gives them. */
export async function readSetFolder(folder) {
  const read = { name: folder.split(sep).at(-1), kind: "", arrives: null, folder, problems: [], problem: null };
  const fail = (problem) => ({ ...read, problem });
  let value;
  try {
    value = JSON.parse(await readFile(join(folder, "set.json"), "utf8"));
  } catch (error) {
    if (error instanceof SyntaxError) return fail("set.json: not valid JSON");
    if (error.code === "ENOENT" || error.code === "ENOTDIR") return fail("set.json: missing");
    throw error;
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return fail("set.json: an object with name, kind, arrives and problems");
  for (const field of ["name", "kind"]) if (!isText(value[field])) return fail(`set.json: ${field} is a text that is not empty`);
  Object.assign(read, { name: value.name.trim(), kind: value.kind.trim() });
  const arrival = arrivalProblem(value.arrives);
  if (arrival) return fail(`set.json: ${arrival}`);
  read.arrives = value.arrives;
  if (!Array.isArray(value.problems) || !value.problems.length) return fail("set.json: problems lists at least one problem");
  const seen = new Set();
  for (const [index, entry] of value.problems.entries()) {
    const at = `set.json: problems[${index}]`;
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) return fail(`${at} is an object with dir, name and side`);
    if (typeof entry.dir !== "string" || !FOLDER_NAME.test(entry.dir)) return fail(`${at}.dir is a folder's name in problems/`);
    if (seen.has(entry.dir)) return fail(`${at}.dir is ${entry.dir} twice`);
    seen.add(entry.dir);
    if (!isText(entry.name)) return fail(`${at}.name is a text that is not empty`);
    if (!SIDES.includes(entry.side)) return fail(`${at}.side is train, aside, or out`);
  }
  for (const entry of value.problems) {
    const problem = await readProblem(folder, entry, read.arrives);
    if (typeof problem === "string") return fail(problem);
    read.problems.push(problem);
  }
  const place = placeProblem(read.arrives, read.problems);
  if (place) return fail(`set.json: ${place}`);
  return read;
}

/** What is wrong with a set's `arrives` alone, or null; whether it needs `column` and `type` depends on its problems (`placeProblem`). */
function arrivalProblem(arrives) {
  if (!arrives || typeof arrives !== "object" || Array.isArray(arrives)) return "arrives is an object with on";
  if (arrives.on === "message") return null;
  if (arrives.on !== "board") return "arrives.on is message or board";
  if (!isText(arrives.board)) return "arrives.board is a text that is not empty";
  for (const field of ["column", "type"]) if (arrives[field] !== undefined && !isText(arrives[field])) return `arrives.${field} is a text that is not empty`;
  return null;
}

/**
 * What is wrong with where a board set puts its problems, once they are read, or null: `column` and `type` say where
 * a problem that is a ticket is put, so a set with one needs them, and a set whose problems are all moments of the
 * board has none to put and leaves them out.
 */
function placeProblem(arrives, problems) {
  if (arrives.on !== "board") return null;
  if (problems.some((problem) => !problem.before.length)) {
    for (const field of ["column", "type"]) if (!isText(arrives[field])) return `arrives.${field} is a text that is not empty: it says where a problem that is a ticket is put`;
    return null;
  }
  for (const field of ["column", "type"]) if (arrives[field] !== undefined) return `arrives.${field} is left out: it says where a problem that is a ticket is put, and every problem of this set is a moment of the board`;
  return null;
}

/** The board's acts a moment of the board may list (public/board.js `ACTIONS`, and the system acts a moment may record). */
export const MOMENT_ACTS = [...ACTIONS, "take", "attempt", "merge-done", "merge-ticket"];
/** The board's own acts, which it does when it merges: they name no actor of the board, or `system`, as its events do. */
const BOARD_ACTS = ["merge-done", "merge-ticket"];
const SYSTEM = "system";
/** The fields a moment's entry may not carry: a recorded moment holds no run, no revision, no time. */
const NOT_RECORDED = ["run", "revision", "at"];
/** The fields of a `work` entry. */
const WORK_FIELDS = ["type", "actor", "ticket", "files", "removed", "message", "commit", "merges"];
/** What a merge commit names as the branch it merged in: the project's own branch, the board directory's. */
const BASE = "base";
/** The fields of a `called` entry: the board called a team on a ticket that came back to it, which it created. */
const CALLED_FIELDS = ["type", "actor", "ticket"];
/** A commit's full hash, as git writes it. */
const HASH = /^[0-9a-f]{40}$/;

/** A path inside a problem's folder, relative, with `/` between folders and no `.` or `..`; or null. */
const relativePath = (value) => {
  if (typeof value !== "string" || !value || value.startsWith("/") || value.includes("\\")) return null;
  const parts = value.split("/");
  return parts.every((part) => part && part !== "." && part !== "..") ? parts.join("/") : null;
};

/**
 * What happened on the board before the team is called, as `before.json` lists it, in order: each entry one of the
 * board's acts (`MOMENT_ACTS`), with that act's own fields, or a `work` entry, a commit of the team on the ticket's
 * branch, resolved to `{ type, actor, ticket, files, removed, message, commit?, folder, paths }`: `folder` the absolute
 * folder of its files and `paths` its files, relative and sorted (null and none for a commit that only removes), and
 * `commit`, when given, the hash the commit had when the moment was recorded, and `merges`, when the commit was a
 * merge, the ticket whose branch it merged in (or `base`, the project's own branch); or a `called` entry, `{ type, actor,
 * ticket }`, the start of a call the board makes without a take (a ticket back with the team that created it). None
 * when the file is absent. Or the sentence that says what
 * is wrong. The board's rules check each act when the moment is replayed (training-place.mjs).
 */
async function readBefore(problemFolder, dir, arrives) {
  const at = `problems/${dir}/before.json`;
  let value;
  try {
    value = JSON.parse(await readFile(join(problemFolder, "before.json"), "utf8"));
  } catch (error) {
    if (error instanceof SyntaxError) return `${at}: not valid JSON`;
    if (error.code === "ENOENT" || error.code === "ENOTDIR") return [];
    throw error;
  }
  if (arrives?.on !== "board") return `${at}: only a problem that arrives on a board is a moment of a board`;
  if (!Array.isArray(value) || !value.length) return `${at}: a list of what happened on the board before the team is called, in order, with at least one entry`;
  const before = [];
  const hashes = new Set();
  for (const [index, entry] of value.entries()) {
    const here = `${at}[${index}]`;
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) return `${here} is an object with type and actor`;
    if (!isText(entry.type)) return `${here}.type is a text that is not empty`;
    const recorded = NOT_RECORDED.find((field) => entry[field] !== undefined);
    if (recorded) return `${here} has ${recorded}: a moment holds no run, no revision and no time, which the run gives its own acts`;
    if (entry.type === "work") {
      const extra = Object.keys(entry).find((key) => !WORK_FIELDS.includes(key));
      if (extra !== undefined) return `${here} has no field ${extra}: a work entry has type, actor, ticket, files, removed, message, commit and merges`;
      for (const field of ["actor", "ticket"]) if (!isText(entry[field])) return `${here}.${field} is a text that is not empty`;
      if (entry.removed !== undefined && (!Array.isArray(entry.removed) || !entry.removed.every((path) => relativePath(path)))) return `${here}.removed is a list of the paths the commit deletes, each relative to the work folder`;
      if (entry.merges !== undefined && !isText(entry.merges)) return `${here}.merges is the id of the ticket whose branch the commit merged in, such as T-1, or ${BASE} for the project's own branch`;
      // A merge may change nothing against its first parent beyond joining the histories: it needs neither.
      if (entry.merges === undefined && entry.files === undefined && !entry.removed?.length) return `${here} has files, or removed with at least one path: a commit writes files, removes them, or both (a merge, with merges, may do neither)`;
      let files = null;
      let folder = null;
      if (entry.files !== undefined) {
        files = relativePath(entry.files);
        if (!files || ["problem.md", "before.json", "folder"].includes(files.split("/")[0])) return `${here}.files is a folder of the problem, inside its folder, beside problem.md and outside folder/`;
        folder = join(problemFolder, ...files.split("/"));
        if (!(await isDirectory(folder))) return `${here}.files names problems/${dir}/${files}, which is not a folder`;
      }
      if (!isText(entry.message)) return `${here}.message is a text that is not empty: the commit's message`;
      if (entry.commit !== undefined) {
        if (typeof entry.commit !== "string" || !HASH.test(entry.commit)) return `${here}.commit is the hash the commit had, 40 characters of 0-9 and a-f`;
        if (hashes.has(entry.commit)) return `${here}.commit is ${entry.commit}, which an earlier work entry gives`;
        hashes.add(entry.commit);
      }
      before.push({ type: "work", actor: entry.actor, ticket: entry.ticket, files, removed: [...(entry.removed ?? [])].sort(), message: entry.message, ...(entry.commit ? { commit: entry.commit } : {}), ...(entry.merges !== undefined ? { merges: entry.merges.trim() } : {}), folder, paths: folder ? await filesUnder(folder) : [] });
      continue;
    }
    if (entry.type === "called") {
      const extra = Object.keys(entry).find((key) => !CALLED_FIELDS.includes(key));
      if (extra !== undefined) return `${here} has no field ${extra}: a called entry has type, actor and ticket`;
      for (const field of ["actor", "ticket"]) if (!isText(entry[field])) return `${here}.${field} is a text that is not empty`;
      if (entry.actor === SYSTEM) return `${here}.actor is ${SYSTEM}, which only the board's own acts name: merge-done and merge-ticket`;
      before.push({ type: "called", actor: entry.actor, ticket: entry.ticket });
      continue;
    }
    if (!MOMENT_ACTS.includes(entry.type)) return `${here}.type is one of ${[...MOMENT_ACTS, "work", "called"].join(", ")}: the board's other acts are the run's own`;
    if (BOARD_ACTS.includes(entry.type)) {
      if (entry.actor !== undefined && entry.actor !== SYSTEM) return `${here}.actor is ${SYSTEM} or left out: ${entry.type} is the board's own act`;
    } else if (!isText(entry.actor)) return `${here}.actor is a text that is not empty`;
    else if (entry.actor === SYSTEM) return `${here}.actor is ${SYSTEM}, which only the board's own acts name: merge-done and merge-ticket`;
    if (entry.ticket !== undefined && typeof entry.ticket !== "string") return `${here}.ticket is a ticket's id, such as T-1`;
    before.push(structuredClone(entry));
  }
  return before;
}

/**
 * The first file of a problem's folder that is no part of a problem, or null: a problem holds `problem.md`,
 * `folder/`, `before.json`, and the folders its `work` entries name; anything else (a misspelt file, a file of another
 * format) would be a part of the problem left out of it.
 */
async function strayOf(problemFolder, before) {
  const named = before.filter((entry) => entry.type === "work" && entry.files).map((entry) => `${entry.files}/`);
  for (const path of await filesUnder(problemFolder)) {
    if (path === "problem.md" || path === "before.json" || path.startsWith("folder/")) continue;
    if (named.some((prefix) => path.startsWith(prefix))) continue;
    return path;
  }
  return null;
}

/**
 * One problem of a set, `{dir, name, side, title, text, folder, files, before}`, or the sentence that says what is
 * wrong. `before`: what happened on its board before the team is called (`readBefore`), none for a problem that is a
 * ticket.
 */
async function readProblem(setFolder, { dir, name, side }, arrives) {
  const at = `problems/${dir}`;
  const problemFolder = join(setFolder, "problems", dir);
  let source;
  try {
    source = await readFile(join(problemFolder, "problem.md"), "utf8");
  } catch (error) {
    if (error.code === "ENOENT" || error.code === "ENOTDIR" || error.code === "EISDIR") return `${at}/problem.md: missing`;
    throw error;
  }
  const [first, ...rest] = source.replace(/^\uFEFF/, "").split(/\r?\n/);
  const title = /^# (.*\S.*)$/.exec(first)?.[1].trim();
  if (!title) return `${at}/problem.md: the first line is "# " and the title`;
  const folder = join(problemFolder, "folder");
  let files = [];
  try {
    const info = await stat(folder);
    if (!info.isDirectory()) return `${at}/folder is a folder`;
    files = await filesUnder(folder);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  const before = await readBefore(problemFolder, dir, arrives);
  if (typeof before === "string") return before;
  const stray = await strayOf(problemFolder, before);
  if (stray) return `${at}/${stray}: no part of a problem, which holds problem.md, folder/, before.json and the folders its work entries name`;
  return { dir, name: name.trim(), side, title, text: rest.join("\n").trim(), folder: files.length || (await isDirectory(folder)) ? folder : null, files, before };
}

/** The sets directly under a directory, by folder name; none when it does not exist. */
async function setsIn(base, builtin) {
  let entries;
  try {
    entries = await readdir(base, { withFileTypes: true });
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }
  const folders = await Promise.all(
    entries.map(async (entry) => (entry.isDirectory() || (entry.isSymbolicLink() && (await isDirectory(join(base, entry.name)))) ? entry.name : null)),
  );
  const names = folders.filter(Boolean).sort();
  return Promise.all(names.map(async (slug) => ({ slug, builtin, ...(await readSetFolder(join(base, slug))) })));
}

/** The files under a directory, as sorted paths relative to it with `/` between folders. */
async function filesUnder(folder) {
  const entries = await readdir(folder, { withFileTypes: true, recursive: true });
  return entries
    .filter((entry) => entry.isFile())
    .map((entry) => relative(folder, join(entry.parentPath, entry.name)).split(sep).join("/"))
    .sort();
}

async function isDirectory(path) {
  try {
    return (await stat(path)).isDirectory();
  } catch (error) {
    if (error.code === "ENOENT" || error.code === "ENOTDIR") return false;
    throw error;
  }
}

function isText(value) {
  return typeof value === "string" && value.trim() !== "";
}
