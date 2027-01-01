// The marks of the looks at the lines of a program: for each run that fails, its file as the annotators saw it
// (`run-N.html` for Pong) and their answers (`run-N.a.json`, and `run-N.b.json` when there is a second), as
// HOW-TO-MARK-LINES.md asks for them. For a task with rules, each run with a file also has the lines that
// decide each (`run-N.rules.json`). Started as a script it checks and freezes them, and reads no value.

import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { basename, extname, join, resolve } from "node:path";
import { rulesOf } from "../tasks/tasks.mjs";
import { checkFreeze, writeFreeze } from "./events.mjs";
import { leaveOut, limitOf, openTask, optionsOf } from "./options.mjs";
import { isBeyond, parametersOf, readJson, runScript } from "./records.mjs";
import { classOf, readOutcomes } from "./whole-runs.mjs";

/** The classes of the runs that left a file. */
const WITH_FILE = ["passed", "failed", "undecided"];
const runsOf = (batches, accepts) => batches.flatMap(({ runs, outcomes }) => runs.filter((run) => accepts(classOf(outcomes.get(run.name)), run)));
/** The runs an annotator marks the fault of, and those whose rules are marked. */
export const failedOf = (batches) => runsOf(batches, (name) => name === "failed");
export const ruledOf = (batches) => runsOf(batches, (name, run) => rulesOf(run.task.code).length > 0 && WITH_FILE.includes(name));
/** The name of the copy of a run's file that the annotators see. */
export const copyOf = (run) => `${run.name}${extname(run.task.file)}`;
/** The lines of a text as the marks are looked up: without the white space at their ends. */
export const trimmedLines = (text) => text.split("\n").map((line) => line.trim());

/** The sets of lines of an answer: `all`, `sure` (sure and written) and `missing`, by number. */
function setsOf({ defects }) {
  const lines = (list) => new Set(list.flatMap((defect) => defect.lines));
  return { all: lines(defects), sure: lines(defects.filter(({ sure, missing }) => sure && !missing)), missing: lines(defects.filter(({ missing }) => missing)) };
}

export const isLine = (line, length) => Number.isInteger(line) && line >= 1 && line <= length;

function readAnswer(file, run, length) {
  const answer = readJson(file);
  const fault = (text) => { throw new Error(`${run}: ${text}`); };
  if (answer.run !== run) fault(`the answer is of ${answer.run}`);
  if (!Array.isArray(answer.defects)) fault("no list of defects");
  for (const { lines, sure, missing = false } of answer.defects) {
    if (!Array.isArray(lines) || typeof sure !== "boolean" || typeof missing !== "boolean") fault("a defect without its lines, or that does not say whether it is sure or missing");
    for (const line of lines) if (!isLine(line, length)) fault(`line ${line} is not in a file of ${length} lines`);
  }
  return setsOf(answer);
}

/** The lines by rule of an answer, which names every rule of the task and no other. */
function readRules(file, run, length) {
  const answer = readJson(file);
  const fault = (text) => { throw new Error(`${run.name}: ${text}`); };
  if (answer.run !== run.name) fault(`the rules are of ${answer.run}`);
  const codes = rulesOf(run.task.code);
  if (Object.keys(answer.rules ?? {}).sort().join() !== codes.toSorted().join()) fault(`the rules have to be ${codes.join(", ")}, each with its list of lines`);
  return Object.fromEntries(codes.map((code) => {
    const lines = answer.rules[code];
    if (!Array.isArray(lines)) fault(`${code} has no list of lines`);
    for (const line of lines) if (!isLine(line, length)) fault(`line ${line} of ${code} is not in a file of ${length} lines`);
    return [code, [...new Set(lines)].sort((a, b) => a - b)];
  }));
}

function readAll(batches, folder, until) {
  const failed = failedOf(batches);
  const ruled = ruledOf(batches);
  const files = existsSync(folder) ? readdirSync(folder).filter((name) => !isBeyond(name, until)) : [];
  const names = (runs) => runs.map((run) => run.name);
  // The marks of a run that is left out of a look stay in the folder, and are not read.
  const known = [...names(failed), ...batches.flatMap(({ dropped = [] }) => dropped)];
  const ofRules = names(ruled).flatMap((name, index) => [`${name}.rules.json`, copyOf(ruled[index])]);
  const stray = files.filter((name) => /^run-\d+\./.test(name) && !known.includes(name.split(".")[0]) && !ofRules.includes(name));
  if (stray.length) throw new Error(`Marks of a run whose game does not fail: ${stray.join(", ")}`);
  const second = files.some((name) => name.endsWith(".b.json"));
  const need = (run, ends, why) => {
    for (const name of [copyOf(run), ...ends.map((end) => `${run.name}.${end}`)]) if (!files.includes(name)) throw new Error(`${run.name} ${why} and has no ${name}`);
    return trimmedLines(readFileSync(join(folder, copyOf(run)), "utf8"));
  };
  const marks = new Map(failed.map((run) => {
    const lines = need(run, ["a.json", ...(second ? ["b.json"] : [])], "fails");
    const answer = (who) => readAnswer(join(folder, `${run.name}.${who}.json`), run.name, lines.length);
    return [run.name, { lines, a: answer("a"), b: second ? answer("b") : null }];
  }));
  const rules = new Map(ruled.map((run) => {
    const lines = need(run, ["rules.json"], "has a file");
    return [run.name, { lines, rules: readRules(join(folder, `${run.name}.rules.json`), run, lines.length) }];
  }));
  return { marks, rules };
}

/** How many lines each annotator marked, and how often the two agree, by their sure and written lines. */
export function countsOf(marks) {
  const all = [...marks.values()];
  const sum = (score) => all.reduce((total, mark) => total + score(mark), 0);
  const of = (who) => ({ lines: sum((mark) => mark[who].all.size), sure: sum((mark) => mark[who].sure.size), missing: sum((mark) => mark[who].missing.size), games_without_a_sure_line: sum((mark) => (mark[who].sure.size ? 0 : 1)) });
  if (!all.length || !all[0].b) return { games: all.length, a: of("a"), b: null, both: null };
  const shared = ({ a, b }) => [...a.sure].filter((line) => b.sure.has(line)).length;
  return {
    games: all.length, a: of("a"), b: of("b"),
    both: { lines: sum(shared), games_with_a_shared_line: sum((mark) => (shared(mark) ? 1 : 0)), games_with_the_same_lines: sum((mark) => (mark.a.sure.size && shared(mark) === mark.a.sure.size && shared(mark) === mark.b.sure.size ? 1 : 0)) },
  };
}

/** In how many programs each rule is decided somewhere, and by how many lines in all. */
function ruleCountsOf(rules) {
  const all = [...rules.values()].map((one) => one.rules);
  const count = (code) => ({ programs: all.filter((one) => one[code].length).length, lines: all.reduce((sum, one) => sum + one[code].length, 0) });
  return { programs: all.length, ...Object.fromEntries(Object.keys(all[0]).map((code) => [code, count(code)])) };
}

/** Checks the marks, writes the digest of each file, and gives the counts. A freeze is written once. */
export function freezeLines(batches, folder) {
  const { marks, rules } = readAll(batches, folder);
  writeFreeze(folder);
  return { ...countsOf(marks), ...(rules.size ? { rules: ruleCountsOf(rules) } : {}) };
}

/**
 * The frozen marks: `{marks, rules, freeze}`, the first two by run. Refuses without a freeze, or when a file was changed
 * since. The files of the runs above the limit `until` are not read.
 */
export function readLineMarks(batches, folder, until = undefined) {
  const frozen = checkFreeze(folder, "line-marks.mjs", (name) => isBeyond(name, until));
  return { ...readAll(batches, folder, until), freeze: frozen };
}

/**
 * The batches of a command line, each with its outcomes file after it, without the runs of the leave-out file:
 * `{task, batches, about, until}`, where `about` is what an output says of that file and of the limit `until`, the largest
 * run number that is read.
 */
export function batchesOf(pairs, options = {}) {
  if (!pairs.length || pairs.length % 2) throw new Error("Give each batch with its outcomes file after it");
  const until = limitOf(options);
  const opened = Array.from({ length: pairs.length / 2 }, (_, index) => {
    const [path, file] = pairs.slice(index * 2, index * 2 + 2);
    const { runs, task } = openTask(path, options.task, until);
    return { path, file, task, runs, outcomes: readOutcomes(file, runs, until) };
  });
  const { batches, about } = leaveOut(opened, options["leave-out"], until);
  return { task: opened[0].task, batches, about: { ...(until === undefined ? {} : { until }), ...about }, until };
}

/** Every run of the batches with its outcome and the class of it: `{batch, run, name, outcome}`. Refuses a run name that occurs twice. */
export function classedOf(batches) {
  const seen = new Set();
  return batches.flatMap(({ path, runs, outcomes }) => runs.map((run) => {
    if (seen.has(run.name)) throw new Error(`${run.name} is in two batches: run names must be unique`);
    seen.add(run.name);
    const outcome = outcomes.get(run.name);
    return { batch: basename(resolve(path)), run, name: classOf(outcome), outcome };
  }));
}

/** What an output says of the batches it read, by names and not whole paths, which would tell the user of the computer. */
export const batchesRead = (batches) => batches.map(({ path, file, runs }) => ({ batch: basename(resolve(path)), outcomes: basename(file), sha256: createHash("sha256").update(readFileSync(file)).digest("hex"), runs: runs.length }));

await runScript(import.meta.url, "[--task <code>] [--leave-out <file>] <marks folder> <batch> <outcomes.jsonl> [<batch> <outcomes.jsonl> ...]", 3, (...args) => {
  const { rest, options } = optionsOf(args, ["task", "leave-out"]);
  const { places: [folder, ...pairs] } = parametersOf(rest, {});
  console.log(JSON.stringify(freezeLines(batchesOf(pairs, options).batches, folder), null, 2));
});
