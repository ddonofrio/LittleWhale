// Problem sets, the problems Agent training runs an agent on: LittleWhale's under the repository's
// problem-sets/littlewhale/, a person's under the home's problem-sets/, one directory each, with the structure
// problem-sets/README.md documents. A set that does not read is still listed, with the first problem found in it, so
// that a person sees what to repair.
import { readdir, readFile, stat } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import { SOURCE_ROOT } from "./builtins.mjs";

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
 * relative and sorted) and `above` (the tickets above its own on its board, from `above.json`; none when absent). Null when no set has that slug.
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
  return read;
}

/** What is wrong with a set's `arrives`, or null. */
function arrivalProblem(arrives) {
  if (!arrives || typeof arrives !== "object" || Array.isArray(arrives)) return "arrives is an object with on";
  if (arrives.on === "message") return null;
  if (arrives.on !== "board") return "arrives.on is message or board";
  for (const field of ["board", "column", "type"]) if (!isText(arrives[field])) return `arrives.${field} is a text that is not empty`;
  return null;
}

/** The fields of a ticket above a problem's (`above.json`), in order. */
const ABOVE_FIELDS = ["type", "title", "text", "notes"];

/**
 * The tickets above a problem's own on its board, as `above.json` lists them, the topmost first and its parent last,
 * each `{type, title, text, notes}`; none when the file is absent. Or the sentence that says what is wrong.
 */
async function readAbove(setFolder, dir, arrives) {
  const at = `problems/${dir}/above.json`;
  let value;
  try {
    value = JSON.parse(await readFile(join(setFolder, "problems", dir, "above.json"), "utf8"));
  } catch (error) {
    if (error instanceof SyntaxError) return `${at}: not valid JSON`;
    if (error.code === "ENOENT" || error.code === "ENOTDIR") return [];
    throw error;
  }
  if (arrives?.on !== "board") return `${at}: only a problem that arrives on a board has tickets above it`;
  if (!Array.isArray(value) || !value.length) return `${at}: a list of the tickets above the problem's, the topmost first, with at least one`;
  const above = [];
  for (const [index, ticket] of value.entries()) {
    const here = `${at}[${index}]`;
    if (!ticket || typeof ticket !== "object" || Array.isArray(ticket)) return `${here} is an object with ${ABOVE_FIELDS.join(", ")}`;
    const extra = Object.keys(ticket).find((key) => !ABOVE_FIELDS.includes(key));
    if (extra !== undefined) return `${here} has no field ${extra}: a ticket above has type, title, text and notes`;
    for (const field of ["type", "title"]) if (!isText(ticket[field])) return `${here}.${field} is a text that is not empty`;
    if (typeof ticket.text !== "string") return `${here}.text is a text`;
    if (!Array.isArray(ticket.notes) || !ticket.notes.every(isText)) return `${here}.notes is a list of texts that are not empty`;
    above.push({ type: ticket.type.trim(), title: ticket.title.trim(), text: ticket.text, notes: [...ticket.notes] });
  }
  return above;
}

/**
 * One problem of a set, `{dir, name, side, title, text, folder, files, above}`, or the sentence that says what is
 * wrong. `above`: the tickets above its own on its board (`readAbove`), none for most.
 */
async function readProblem(setFolder, { dir, name, side }, arrives) {
  const at = `problems/${dir}`;
  let source;
  try {
    source = await readFile(join(setFolder, "problems", dir, "problem.md"), "utf8");
  } catch (error) {
    if (error.code === "ENOENT" || error.code === "ENOTDIR" || error.code === "EISDIR") return `${at}/problem.md: missing`;
    throw error;
  }
  const [first, ...rest] = source.replace(/^﻿/, "").split(/\r?\n/);
  const title = /^# (.*\S.*)$/.exec(first)?.[1].trim();
  if (!title) return `${at}/problem.md: the first line is "# " and the title`;
  const folder = join(setFolder, "problems", dir, "folder");
  let files = [];
  try {
    const info = await stat(folder);
    if (!info.isDirectory()) return `${at}/folder is a folder`;
    files = await filesUnder(folder);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  const above = await readAbove(setFolder, dir, arrives);
  if (typeof above === "string") return above;
  return { dir, name: name.trim(), side, title, text: rest.join("\n").trim(), folder: files.length || (await isDirectory(folder)) ? folder : null, files, above };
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
