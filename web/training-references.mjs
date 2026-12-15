// The reference library of Agent training: the yardsticks a training measures against, one entry per workflow and
// problem. An entry is what the reference model did with a problem in a workflow: the problem's matters, its first
// run whole (output, files, trace, numbers, tool failures), its second run for the measure (output, files, numbers,
// tool failures, without its trace), and a record of the measure: who made it, when, the print of what the reference
// read in the place (training-store.mjs `readingPrintOf`), the problem's print and how it arrives. LittleWhale's own
// entries are in the repository's references/littlewhale/, a person's in the home's references/, with one layout:
// <workflow id>/<problem set>/<problem>/. A training writes the reference it measured to the person's library,
// replacing the entry of that workflow and problem, and never writes LittleWhale's. An entry holds nothing of the
// machine it was made on: it is scrubbed when it is written (`writeReference`), so copying a person's entry into the
// repository is a plain copy. Nor does it hold other people's text: what a call of a web tool brought from outside
// the project (a page fetched, a search's results) is replaced in the kept trace by a note (`outsideNote`), wherever
// the trace repeats it. Nor what only the provider can use (`withoutProvider`): what the runtime keeps to resume a
// conversation with it, and the ids it gave. See references/README.md and web/README.md.
import { randomUUID } from "node:crypto";
import { cp, mkdir, readFile, readdir, realpath, rename, rm, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, relative, sep } from "node:path";
import { SOURCE_ROOT } from "./builtins.mjs";
import { allTools, readTool } from "./tool-library.mjs";
import { canonical } from "./training-store.mjs";

/** What stands for a run's own folder in an entry's texts, whatever folder the run was made in. */
export const RUN_FOLDER = "<run>";
/** What stands for the person's LittleWhale home and their home folder. */
const HOME_FOLDER = "<home>";
const USER_FOLDER = "~";
/** The files of an entry's first run, which is kept whole, and of its second, which is kept for the measure. */
const WHOLE = ["output.md", "stats.json", "failures.json", "trace.jsonl", "run.json"];
const MEASURE = ["output.md", "stats.json", "failures.json"];
/** The tool library's category of the tools that bring text from outside the project: fetching a page, searching, browsing. */
export const OUTSIDE_CATEGORY = "web";
/** How a kept note begins, so that a reader, and a test, tells it from a result. */
export const NOT_KEPT = "Not kept:";
/** A text shorter than this is not looked for again elsewhere in a trace: a short result can match by chance. */
const REPEATED_AT_LEAST = 200;

/** The keys of a trace event's data that hold what a call cost. */
const COST_KEYS = new Set(["cost", "costFrom"]);
const ID = /^[a-f0-9-]{36}$/;
const SLUG = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

/** LittleWhale's own entries, in the repository. */
export const builtinReferencesDir = (root = SOURCE_ROOT) => join(root, "references", "littlewhale");
/** A person's entries, in the home. */
export const ownReferencesDir = (home) => join(home, "references");
/** The folder of an entry in a library. */
export const entryDir = (library, { workflowId, problemSet, problem }) => join(library, workflowId, problemSet, problem);

/** Whether a training's reference run is kept whole: one kept for the measure only has no trace. */
export const keptWhole = (run) => exists(join(run, "trace.jsonl"));

const exists = (path) => stat(path).then(() => true, (error) => (error.code === "ENOENT" || error.code === "ENOTDIR" ? false : Promise.reject(error)));
const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const isText = (value) => typeof value === "string" && value.trim() !== "";

async function readJson(file) {
  try {
    return { value: JSON.parse(await readFile(file, "utf8")) };
  } catch (error) {
    if (error.code === "ENOENT") return { missing: true };
    if (error instanceof SyntaxError) return { broken: true };
    throw error;
  }
}

/** What is wrong with an entry's record, as a sentence, or null. */
function recordProblem(record) {
  if (!isObject(record)) return "record.json is an object";
  if (!isObject(record.workflow) || !ID.test(record.workflow.id ?? "") || !isText(record.workflow.name)) return "record.json: workflow is {id, name} of the workflow measured";
  if (!ID.test(record.agentId ?? "")) return "record.json: agentId is the agent whose place the reference model took";
  if (!SLUG.test(record.problemSet ?? "")) return "record.json: problemSet is the slug of the problem set";
  if (!isObject(record.problem) || !SLUG.test(record.problem.dir ?? "") || !isText(record.problem.name) || !/^[a-f0-9]{64}$/.test(record.problem.print ?? "")) return "record.json: problem is {dir, name, print}";
  if (!isObject(record.arrives) || !["message", "board"].includes(record.arrives.on)) return "record.json: arrives is how the problem arrives, as its set says";
  if (!/^[a-f0-9]{64}$/.test(record.reading ?? "")) return "record.json: reading is the print of what the reference read in the place";
  const by = record.madeBy;
  if (!isObject(by) || !isText(by.key) || !isText(by.modelId) || typeof by.name !== "string" || typeof by.vendor !== "string" || !(by.effort === null || isText(by.effort))) return "record.json: madeBy is the reference model, {key, modelId, name, vendor, effort}";
  for (const key of Object.keys(by)) if (!["key", "modelId", "name", "vendor", "effort"].includes(key)) return `record.json: madeBy has no field ${key}`;
  if (!isText(record.measuredAt) || Number.isNaN(Date.parse(record.measuredAt))) return "record.json: measuredAt is the time the matters were listed";
  return null;
}

/** What is wrong with a list of matters, as a sentence, or null. */
export function mattersProblem(matters) {
  if (!Array.isArray(matters) || !matters.length) return "matters.json is a list of matters, at least one";
  for (const [index, matter] of matters.entries()) {
    if (!isObject(matter) || !isText(matter.text) || typeof matter.in1 !== "boolean" || typeof matter.in2 !== "boolean") return `matters.json: matter ${index + 1} is {text, in1, in2}`;
  }
  return null;
}

/**
 * An entry read and checked: `{dir, record, matters}`, or `{dir, problem}` with the first thing wrong with it, as a
 * sentence that names the file.
 */
export async function readReference(dir) {
  const record = await readJson(join(dir, "record.json"));
  if (record.missing) return { dir, problem: "record.json is missing" };
  if (record.broken) return { dir, problem: "record.json does not read as JSON" };
  const wrong = recordProblem(record.value);
  if (wrong) return { dir, problem: wrong };
  const matters = await readJson(join(dir, "matters.json"));
  if (matters.missing) return { dir, problem: "matters.json is missing" };
  if (matters.broken) return { dir, problem: "matters.json does not read as JSON" };
  const badMatters = mattersProblem(matters.value);
  if (badMatters) return { dir, problem: badMatters };
  for (const [run, files] of [["1", WHOLE], ["2", MEASURE]]) {
    for (const file of files) if (!(await exists(join(dir, run, file)))) return { dir, problem: `${run}/${file} is missing: run ${run} keeps ${files.join(", ")}` };
    for (const file of ["stats.json", "failures.json"]) {
      const read = await readJson(join(dir, run, file));
      if (read.broken || (file === "failures.json" ? !Array.isArray(read.value) : !isObject(read.value))) return { dir, problem: `${run}/${file} does not read as ${file === "failures.json" ? "a list" : "an object"}` };
    }
  }
  if (await exists(join(dir, "2", "trace.jsonl"))) return { dir, problem: "2/trace.jsonl is there: run 2 is kept for the measure, without its trace" };
  return { dir, record: record.value, matters: matters.value };
}

/** The entries of one library, each `readReference`'s answer with its `library`. */
async function entriesOf(base, library) {
  const entries = [];
  for (const workflow of await folders(base)) {
    for (const set of await folders(join(base, workflow))) {
      for (const problem of await folders(join(base, workflow, set))) entries.push({ library, ...(await readReference(join(base, workflow, set, problem))) });
    }
  }
  return entries;
}

/** Every entry: the person's, then LittleWhale's. An entry that does not read keeps its `problem` and is never taken. */
export async function listReferences(home, root = SOURCE_ROOT) {
  return [...(await entriesOf(ownReferencesDir(home), "own")), ...(await entriesOf(builtinReferencesDir(root), "littlewhale"))];
}

/**
 * The entry a training takes for one problem, or why it measures the reference instead: `{entry}` with the entry
 * read, or `{measure}`, one of `none` (no entry of this workflow for this problem), `texts` (an entry for this problem
 * was made while the workflow's texts were otherwise), or `problem` (an entry of this problem's set and folder was
 * made on another text, other files, or another arrival). The person's own entry is looked at first.
 * @param {string} home
 * @param {{ workflowId: string, problemSet: string, problem: string, print: string, arrives: object, reading: string }} wanted
 */
export async function referenceFor(home, { workflowId, problemSet, problem, print, arrives, reading }, root = SOURCE_ROOT) {
  const entries = (await listReferences(home, root)).filter((entry) => entry.record && entry.record.workflow.id === workflowId);
  const same = entries.filter((entry) => entry.record.problem.print === print && canonical(entry.record.arrives) === canonical(arrives));
  const entry = same.find((each) => each.record.reading === reading);
  if (entry) return { entry };
  if (same.length) return { measure: "texts" };
  if (entries.some((each) => each.record.problemSet === problemSet && each.record.problem.dir === problem)) return { measure: "problem" };
  return { measure: "none" };
}

/**
 * Copies an entry into a training's reference/<problem>/: its matters, and its two runs as it keeps them. A run already
 * there is left, so copying again after a stop finishes the copy.
 */
export async function copyReference(entry, to) {
  for (const run of ["1", "2"]) {
    const target = join(to, run);
    if (await exists(join(target, "stats.json"))) continue;
    const ready = `${target}.taking`;
    await rm(ready, { recursive: true, force: true });
    await rm(target, { recursive: true, force: true });
    await mkdir(to, { recursive: true });
    await cp(join(entry, run), ready, { recursive: true });
    await rename(ready, target);
  }
  if (!(await exists(join(to, "matters.json")))) await cp(join(entry, "matters.json"), join(to, "matters.json"));
}

/**
 * Writes the reference a training measured for one problem to the person's library, scrubbed, replacing the entry of
 * that workflow and problem: the training's reference/<problem>/ folder's matters and two runs, and `record`.
 * Answers the entry's folder.
 * @param {string} home  the LittleWhale home the training was made in
 * @param {string} from  the training's reference/<problem>/
 * @param {object} record  the entry's record (`recordProblem` says its shape)
 * @param {{ into?: string }} [where]  the library written to: the home's by default
 */
export async function writeReference(home, from, record, { into = ownReferencesDir(home) } = {}) {
  const wrong = recordProblem(record);
  if (wrong) throw new Error(wrong);
  const outside = await outsideTools();
  const to = entryDir(into, { workflowId: record.workflow.id, problemSet: record.problemSet, problem: record.problem.dir });
  const ready = `${to}.${randomUUID()}.writing`;
  await mkdir(ready, { recursive: true });
  try {
    await writeFile(join(ready, "record.json"), `${JSON.stringify(record, null, 2)}\n`);
    await writeFile(join(ready, "matters.json"), (await scrubberFor([from], home))(await readFile(join(from, "matters.json"), "utf8")));
    for (const [run, files] of [["1", WHOLE], ["2", MEASURE]]) await scrubRun(join(from, run), join(ready, run), { files, home, outside });
    await rm(to, { recursive: true, force: true });
    await mkdir(dirname(to), { recursive: true });
    await rename(ready, to);
  } catch (error) {
    await rm(ready, { recursive: true, force: true });
    throw error;
  }
  return to;
}

/**
 * One run's `files` and the files it made (files/), with nothing of the machine: in every text, the run's folder (as
 * given and as the system resolves it) becomes `<run>`, the LittleWhale home `<home>`, and the person's home folder
 * `~`; a run's cost is left out of its numbers and of its trace. Its scratch (work/, home/), its logs and its nodes'
 * compiled definitions are not copied.
 */
async function scrubRun(from, to, { files, home, outside }) {
  const scrub = await scrubberFor([from], home);
  await mkdir(to, { recursive: true });
  for (const file of files) {
    let text = await readFile(join(from, file), "utf8");
    if (file === "stats.json") text = `${JSON.stringify({ ...JSON.parse(text), cost: null }, null, 2)}\n`;
    if (file === "trace.jsonl") text = withoutProvider(withoutOutside(text.split("\n").filter((line) => line.trim()).map((line) => withoutCost(JSON.parse(line))), outside)).map((event) => `${JSON.stringify(event)}\n`).join("");
    await writeFile(join(to, file), scrub(text));
  }
  const made = join(from, "files");
  if (!(await exists(made))) return;
  for (const entry of await readdir(made, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const path = join(entry.parentPath, entry.name);
    const target = join(to, "files", relative(made, path));
    await mkdir(dirname(target), { recursive: true });
    const bytes = await readFile(path);
    await writeFile(target, bytes.includes(0) ? bytes : scrub(bytes.toString("utf8")));
  }
}

/**
 * The scrubbing of a text: each of `runs` (as given and as the system resolves it) becomes `<run>`, the LittleWhale
 * home `<home>`, and the person's home folder `~`, the longest first.
 */
async function scrubberFor(runs, home) {
  const both = async (paths) => [...new Set((await Promise.all(paths.map(async (path) => [path, await realpath(path).catch(() => path)]))).flat())].sort((a, b) => b.length - a.length);
  const folders = await both(runs);
  const homes = await both([home]);
  const user = homedir();
  return (text) => {
    let out = text;
    for (const folder of folders) out = out.split(folder).join(RUN_FOLDER);
    for (const folder of homes) out = out.split(folder).join(HOME_FOLDER);
    if (user && user !== "/") out = out.split(user).join(USER_FOLDER);
    return out;
  };
}

let outsideIds = null;
/** The ids of the tools that bring text from outside the project: those of the tool library's `web` category. */
export async function outsideTools() {
  if (outsideIds) return outsideIds;
  const ids = new Set();
  for (const tool of await allTools()) if ((await readTool(tool.path))?.category === OUTSIDE_CATEGORY) ids.add(tool.id);
  outsideIds = ids;
  return ids;
}

/**
 * The note that stands for what a call of a web tool brought from outside: the tool, what it was asked (the address,
 * or the search), how many characters came back, and why the text is not kept.
 * @param {string} tool  the tool's name, as the call gives it
 * @param {string} args  the call's arguments, as the trace gives them
 * @param {number} length  the characters of its result
 */
export function outsideNote(tool, args, length) {
  let asked;
  try {
    const value = JSON.parse(args);
    const queries = [value?.query, ...(Array.isArray(value?.queries) ? value.queries : [])].filter((each) => typeof each === "string");
    asked = typeof value?.url === "string" ? value.url : queries.length ? `the ${queries.length === 1 ? "search" : "searches"} ${queries.map((each) => JSON.stringify(each)).join(", ")}` : String(args);
  } catch {
    asked = String(args);
  }
  return `${NOT_KEPT} this ${tool} call, for ${asked}, brought ${length} characters from outside the project. That text is its owner's, so a reference keeps only this note.`;
}

/**
 * A trace's events with what web tools brought from outside replaced by its note: the text of each result that is not
 * an error, and the same text wherever another event repeats it (a later request's context, a compaction record).
 */
function withoutOutside(events, outside) {
  const calls = new Map();
  for (const event of events) if (event?.type === "tool/call" && outside.has(event.data?.name)) calls.set(event.data.callId, event.data);
  const notes = new Map();
  const replaced = new Set();
  for (const event of events) {
    const message = event?.type === "tool/result" ? event.data?.message : null;
    const call = message && calls.get(message.toolCallId);
    if (!call || message.isError === true || !Array.isArray(message.content)) continue;
    const texts = message.content.filter((part) => typeof part?.text === "string").map((part) => part.text);
    const note = outsideNote(call.name, typeof call.arguments === "string" ? call.arguments : JSON.stringify(call.arguments ?? {}), texts.reduce((sum, text) => sum + text.length, 0));
    for (const text of texts) if (text.length >= REPEATED_AT_LEAST) notes.set(text, note);
    message.content = [{ type: "text", text: note }];
    replaced.add(event);
  }
  if (!notes.size) return events;
  const strip = (value) => {
    if (typeof value === "string") {
      let out = value;
      for (const [text, note] of notes) if (out.includes(text)) out = out.split(text).join(note);
      return out;
    }
    if (Array.isArray(value)) return value.map(strip);
    if (!isObject(value)) return value;
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, strip(item)]));
  };
  return events.map((event) => (replaced.has(event) ? event : strip(event)));
}

/**
 * A trace's events without what only the provider can use, which also ties them to the account that made them, as
 * the runtime's message format names it (vendor/deepseek/packages/llm/llm/src/message.ts and types.ts): every
 * `replayState` (an assistant message's `source.replayState`, the adapter-private state kept to replay its response,
 * and a `finish` chunk's `ReplayEnvelope`; it holds the provider's response ids, the signatures and any encrypted or
 * redacted reasoning, and prefix digests), and a failure's `requestId` (`LlmFailure`'s provider request id). The ids
 * the provider gave to tool calls (`ToolCallId`) pair a call with its result, so each is renamed `call-<n>` in the order
 * first seen, wherever it sits. The readable parts stay: text, reasoning text, tool calls and results, usage, and the
 * provider and model a message names.
 */
export function withoutProvider(events) {
  const callIds = new Map();
  const seen = (id) => {
    if (typeof id === "string" && id && !callIds.has(id)) callIds.set(id, `call-${callIds.size + 1}`);
  };
  const collect = (value) => {
    if (Array.isArray(value)) return value.forEach(collect);
    if (!isObject(value)) return;
    if (value.type === "tool-call" || value.type === "tool-call-delta") seen(value.id);
    if (value.role === "tool") seen(value.toolCallId);
    if (value.kind === "tool") seen(value.callId);
    for (const item of Object.values(value)) collect(item);
  };
  for (const event of events) {
    if (event?.type === "tool/call") seen(event.data?.callId);
    collect(event?.data);
  }
  const isFailure = (value) => typeof value.message === "string" && typeof value.code === "string";
  const strip = (value) => {
    if (typeof value === "string") return callIds.get(value) ?? value;
    if (Array.isArray(value)) return value.map(strip);
    if (!isObject(value)) return value;
    return Object.fromEntries(Object.entries(value).filter(([key]) => key !== "replayState" && !(key === "requestId" && isFailure(value))).map(([key, item]) => [key, strip(item)]));
  };
  return events.map((event) => (isObject(event) ? { ...event, data: strip(event.data) } : event));
}

/** A trace event without what its calls cost, at any depth of its data. */
function withoutCost(event) {
  const strip = (value) => {
    if (Array.isArray(value)) return value.map(strip);
    if (!isObject(value)) return value;
    return Object.fromEntries(Object.entries(value).filter(([key]) => !COST_KEYS.has(key)).map(([key, item]) => [key, strip(item)]));
  };
  return isObject(event) ? { ...event, data: strip(event.data) } : event;
}

/** The model of a sheet as an entry's record names it: nothing local to one home, such as its provider. */
export const madeByOf = (model) => ({ key: model.key, modelId: model.modelId, name: model.name ?? "", vendor: model.vendor ?? "", effort: model.effort ?? null });

/** The path of an entry relative to its library, with `/`. */
export const entryPath = (entry, library) => relative(library, entry).split(sep).join("/");

/** The names of a directory's folders, sorted; none when it does not exist. */
async function folders(dir) {
  try {
    return (await readdir(dir, { withFileTypes: true })).filter((entry) => entry.isDirectory() && !/\.(writing|taking)$/.test(entry.name)).map((entry) => entry.name).sort();
  } catch (error) {
    if (error.code === "ENOENT" || error.code === "ENOTDIR") return [];
    throw error;
  }
}
