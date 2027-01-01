// The marks of the looks at the line of the fault: for each game that fails, the file as its annotators saw it
// (`run-N.html`) and their answers (`run-N.a.json`, and `run-N.b.json` when there is a second), as
// HOW-TO-MARK-LINES.md asks for them. Started as a script it checks and freezes them, and reads no value.

import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { checkFreeze, writeFreeze } from "./events.mjs";
import { openBatch, readJson, runScript } from "./records.mjs";
import { classOf, readOutcomes } from "./whole-runs.mjs";

const failedOf = (batches) => batches.flatMap(({ runs, outcomes }) => runs.filter((run) => classOf(outcomes.get(run.name)) === "failed").map((run) => run.name));

/** The sets of lines of an answer: `all`, `sure` (sure and written) and `missing`, by number. */
function setsOf({ defects }) {
  const lines = (list) => new Set(list.flatMap((defect) => defect.lines));
  return { all: lines(defects), sure: lines(defects.filter(({ sure, missing }) => sure && !missing)), missing: lines(defects.filter(({ missing }) => missing)) };
}

function readAnswer(file, run, length) {
  const answer = readJson(file);
  const fault = (text) => { throw new Error(`${run}: ${text}`); };
  if (answer.run !== run) fault(`the answer is of ${answer.run}`);
  if (!Array.isArray(answer.defects)) fault("no list of defects");
  for (const { lines, sure, missing = false } of answer.defects) {
    if (!Array.isArray(lines) || typeof sure !== "boolean" || typeof missing !== "boolean") fault("a defect without its lines, or that does not say whether it is sure or missing");
    for (const line of lines) if (!Number.isInteger(line) || line < 1 || line > length) fault(`line ${line} is not in a file of ${length} lines`);
  }
  return setsOf(answer);
}

function readAll(batches, folder) {
  const failed = failedOf(batches);
  const files = existsSync(folder) ? readdirSync(folder) : [];
  const stray = files.filter((name) => /^run-\d+\./.test(name) && !failed.includes(name.split(".")[0]));
  if (stray.length) throw new Error(`Marks of a run whose game does not fail: ${stray.join(", ")}`);
  const second = files.some((name) => name.endsWith(".b.json"));
  return new Map(failed.map((run) => {
    for (const end of ["html", "a.json", ...(second ? ["b.json"] : [])]) if (!files.includes(`${run}.${end}`)) throw new Error(`${run} fails and has no ${run}.${end}`);
    const lines = readFileSync(join(folder, `${run}.html`), "utf8").split("\n").map((line) => line.trim());
    const answer = (who) => readAnswer(join(folder, `${run}.${who}.json`), run, lines.length);
    return [run, { lines, a: answer("a"), b: second ? answer("b") : null }];
  }));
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

/** Checks the marks of every failed game, writes the digest of each file, and gives the counts. A freeze is written once. */
export function freezeLines(batches, folder) {
  const marks = readAll(batches, folder);
  writeFreeze(folder);
  return countsOf(marks);
}

/** The frozen marks: `{marks, freeze}`, `marks` by run. Refuses without a freeze, or when a file was changed since. */
export function readLineMarks(batches, folder) {
  const frozen = checkFreeze(folder, "line-marks.mjs");
  return { marks: readAll(batches, folder), freeze: frozen };
}

/** The batches of a command line, each with its outcomes file after it. */
export function batchesOf(pairs) {
  if (!pairs.length || pairs.length % 2) throw new Error("Give each batch with its outcomes file after it");
  return Array.from({ length: pairs.length / 2 }, (_, index) => {
    const [path, file] = pairs.slice(index * 2, index * 2 + 2);
    const runs = openBatch(path);
    return { path, file, runs, outcomes: readOutcomes(file, runs) };
  });
}

await runScript(import.meta.url, "<marks folder> <batch> <outcomes.jsonl> [<batch> <outcomes.jsonl> ...]", 3, (folder, ...pairs) => {
  console.log(JSON.stringify(freezeLines(batchesOf(pairs), folder), null, 2));
});
