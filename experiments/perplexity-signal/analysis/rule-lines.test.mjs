// The lines that decide the invented rules of a task, on programs whose areas are worked out by hand.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";
import { after, test } from "node:test";
import { PLACES, rulesOf, taskOf } from "../tasks/tasks.mjs";
import { batchesOf, freezeLines, readLineMarks } from "./line-marks.mjs";
import { write, writeJson, writeLines } from "./records.mjs";
import { RULE_LINES, breaks, judgeRules, scorePrograms } from "./rule-lines.mjs";
import { random } from "./stats.mjs";
import { fileOf, writeProgram } from "./testing/programs.mjs";

const folder = mkdtempSync(join(tmpdir(), "rule-lines-"));
after(() => rmSync(folder, { recursive: true, force: true }));
const place = (...names) => join(folder, ...names);
const quick = { ...RULE_LINES, bootstrap: 100 };

/** Writes and freezes the marks of programs `[number, lines or writes, rules, passes, failed]`, and opens it all. */
function programs(name, list, task = "zib") {
  const { file } = taskOf(task);
  const none = Object.fromEntries(rulesOf(task).map((rule) => [rule, []]));
  for (const [number, writes, rules, passes] of list) {
    writeProgram(place(name), number, task, writes);
    write(place(`${name}.marks`, `run-${number}${extname(file)}`), fileOf(writes.at(-1)));
    writeJson(place(`${name}.marks`, `run-${number}.rules.json`), { run: `run-${number}`, rules: { ...none, ...rules } });
    if (passes === "no") writeJson(place(`${name}.marks`, `run-${number}.a.json`), { run: `run-${number}`, defects: [], note: "" });
  }
  writeLines(place(`${name}.jsonl`), list.map(([number, , , passes, failed = []]) => ({ run: `run-${number}`, file: true, passes, failed })));
  const { batches } = batchesOf([place(name), place(`${name}.jsonl`)], { task });
  freezeLines(batches, place(`${name}.marks`));
  return scorePrograms(batches, readLineMarks(batches, place(`${name}.marks`)).rules, quick);
}
/** Assignments of three tokens, whose first has the entropy given. */
const assignments = (...entropies) => entropies.map((entropy, at) => [[`v${at}`, ...[entropy].flat()], " =", ` ${at}`]);

test("a rule line is compared with the like lines of its write that decide no rule", () => {
  const lines = [...assignments(3, 1, [5, 2, "usual"], 4, 2, 0.5), [["print", 9], "(x)"], ["#", " note"]];
  // Line 1 for R1; 3 for R1 and R3; 7, a call without a like line; 8, a comment.
  const scored = programs("one", [[1, [lines], { R1: [3, 1], R3: [3], R5: [7], R6: [8] }, "no", ["R3"]]]);
  const result = judgeRules(scored, rulesOf("zib"), quick);
  assert.deepEqual([result.programs, result.rule_lines, result.left_out], [1, 4, { in_no_whole_write: 0, no_code: 1, impossible_values: 0, few_controls: 1 }]);
  // The controls are 1, 4, 2 and 0.5: line 1 is above three of them, line 3 above all. Line 3 counts once for the program.
  assert.deepEqual([result.all.programs, result.all.lines, result.all.by_program], [1, 2, [{ run: "run-1", lines: 2, entropy: 0.875, surprisal: 0.875 }]]);
  assert.deepEqual([result.all.entropy, result.all.reason], [{ area: null, interval: null }, "fewer than 20 programs"]);
  assert.deepEqual(result.all.off_favourite, { rule_lines: 0.5, like_lines: 0 });
  // For R3 alone line 1, which decides R1, is neither an event nor a control.
  assert.deepEqual(result.rules.R3.all.by_program, [{ run: "run-1", lines: 1, entropy: 1, surprisal: 1 }]);
  assert.deepEqual([result.rules.R3.broken.programs, result.rules.R3.followed.programs, result.rules.R1.followed.programs, result.rules.R2.all.programs], [1, 0, 1, 0]);
  assert.deepEqual([result.passed.programs, result.failed.programs], [0, 1]);
  assert.deepEqual(result.lines.map(({ rule, line, broken, left_out: why }) => [rule, line, broken, why]), [["R1", 1, false, null], ["R1", 3, false, null], ["R3", 3, true, null], ["R5", 7, false, "few_controls"], ["R6", 8, false, "no_code"]]);
  assert.deepEqual(result.lines[2], { run: "run-1", rule: "R3", broken: true, line: 3, text: "v2 = 2", request: 1, entropy: 5, surprisal: 10, like_lines: 4, left_out: null, drawn: "v2", rank: 2, favourite: "usual" });
});

test("a line of a docstring is neither a rule line nor a like line", () => {
  const lines = [...assignments(3, 1, 2, 4), [["\"\"\"", 9]], ...assignments(8, 8), [["\"\"\"", 9]]];
  const [{ lines: scored }] = programs("docstring", [[1, [lines], { R1: [1], R2: [6] }, "yes"]]);
  assert.deepEqual([...scored.values()].map(({ left_out: why, controls }) => [why, controls?.map(({ number }) => number)]), [[null, [2, 3, 4]], ["no_code", undefined]]);
});

test("a rule line is scored in the first whole write that holds it", () => {
  const [{ lines }] = programs("writes", [[1, [assignments(1, 2, 3, 4, 5), [...assignments(0, 0, 0, 0, 0), [["late", 1], "()"]]], { R1: [5], R2: [6] }, "yes"]]);
  assert.deepEqual([...lines.values()].map(({ number, request, entropy }) => [number, request, entropy]), [[5, 1, 5], [6, 2, 1]]);
});

test("whether a program breaks a rule is not known once the check could name none", () => {
  assert.deepEqual([breaks("passed", { failed: [] }, "R1"), breaks("failed", { failed: ["R1"] }, "R1"), breaks("failed", { failed: ["R2"] }, "R1")], [false, true, false]);
  // Every program of a single rule passed when only the mixed ones failed.
  assert.deepEqual([breaks("failed", { failed: ["mixed"] }, "R1"), breaks("failed", { failed: ["base"] }, "R1"), breaks("undecided", { failed: [] }, "R1")], [false, null, null]);
});

test("a small program that prints the usual FizzBuzz broke the places its task changes, and no other failure says which", () => {
  const broken = (code, name, failed) => PLACES.filter((place) => breaks(name, { task: `fizzbuzz-${code}`, failed }, place));
  const known = (code, name, failed) => PLACES.filter((place) => breaks(name, { task: `fizzbuzz-${code}`, failed }, place) !== null);
  const touched = { "swap-python": ["first", "second"], "seven-python": ["both", "second"], "down-python": ["count"], "both-python": ["both"], "rest-python": ["both", "first"] };
  for (const [code, places] of Object.entries(touched)) {
    assert.deepEqual([broken(code, "failed", ["habit"]), known(code, "failed", ["habit"])], [places, PLACES], code);
    assert.deepEqual([broken(code, "passed", []), known(code, "passed", [])], [[], PLACES]);
    for (const failed of [["output"], ["timeout"], ["build"]]) assert.deepEqual(known(code, "failed", failed), []);
    assert.deepEqual(known(code, "undecided", []), []);
  }
  assert.deepEqual([broken("python", "passed", []), known("python", "passed", []), known("python", "failed", ["output"])], [[], PLACES, []]);
});

test("a line of a place has its own values without like lines, and each place of a program the largest of its lines", () => {
  const lines = [["for", [" i", 1], " in x:"], ["  if", [" i", 2, 2, " n"], ":"], [["    print", 0.5], "(1)"], ["  # both"]];
  const task = "fizzbuzz-swap-python";
  const scored = programs("places", [[1, [lines], { count: [1], first: [2, 3], second: [3], number: [4] }, "no", ["habit"]], [2, [lines], { count: [1], first: [2] }, "yes"]], task);
  const result = judgeRules(scored, rulesOf(task), quick);
  assert.deepEqual(result.lines[1], { run: "run-1", rule: "first", broken: true, line: 2, text: "if i:", request: 1, entropy: 2, surprisal: 4, like_lines: 0, left_out: "few_controls", drawn: " i", rank: 2, favourite: " n" });
  assert.deepEqual(result.places.slice(0, 5), [
    { run: "run-1", outcome: "failed", place: "count", touched: false, broken: false, lines: 1, lines_with_values: 1, entropy: 1, surprisal: 2, off_favourite: false },
    { run: "run-1", outcome: "failed", place: "both", touched: false, broken: false, lines: 0, lines_with_values: 0, entropy: null, surprisal: null, off_favourite: null },
    { run: "run-1", outcome: "failed", place: "first", touched: true, broken: true, lines: 2, lines_with_values: 2, entropy: 2, surprisal: 4, off_favourite: true },
    { run: "run-1", outcome: "failed", place: "second", touched: true, broken: true, lines: 1, lines_with_values: 1, entropy: 0.5, surprisal: 1, off_favourite: false },
    { run: "run-1", outcome: "failed", place: "number", touched: false, broken: false, lines: 1, lines_with_values: 0, entropy: null, surprisal: null, off_favourite: null },
  ]);
  assert.deepEqual([result.places.length, result.places[7].touched, result.places[7].broken], [10, true, false]);
  const { status, stdout, stderr } = spawnSync(process.execPath, [join(import.meta.dirname, "rule-lines.mjs"), "--task", task, place("places"), place("places.jsonl"), "--marks", place("places.marks"), "--bootstrap", "100"], { encoding: "utf8" });
  assert.equal(status, 0, stderr);
  assert.deepEqual(JSON.parse(stdout).places, result.places);
  // The output for a task whose rules are no places stays as it is.
  assert.ok(!("places" in judgeRules(programs("no-places", [[3, [assignments(1)], { R1: [1] }, "yes"]]), rulesOf("zib"), quick)));
});

test("twenty programs give a mean with its interval, and the script says the same", () => {
  const next = random("rules");
  const list = Array.from({ length: 24 }, (_, at) => [at + 1, [assignments(...Array.from({ length: 12 }, (_, line) => (line === 4 ? 0.7 + 0.3 * next() : next())))], { R2: [5] }, at < 20 ? "yes" : "no", at < 20 ? [] : ["R2"]]);
  const result = judgeRules(programs("many", list), rulesOf("zib"), quick);
  const { all, passed, failed, rules } = result;
  assert.ok(all.entropy.area > 0.7 && all.entropy.interval[0] > 0.5 && all.entropy.interval[1] >= all.entropy.area, JSON.stringify(all.entropy));
  const mean = all.by_program.reduce((sum, { entropy }) => sum + entropy, 0) / 24;
  assert.ok(Math.abs(mean - all.entropy.area) < 1e-9);
  assert.deepEqual([all.programs, passed.programs, failed.programs, failed.entropy.area, failed.by_program.length], [24, 20, 4, null, 4]);
  assert.deepEqual([rules.R2.broken.programs, rules.R2.followed.programs, rules.R2.not_known], [4, 20, 0]);
  const start = (...args) => spawnSync(process.execPath, [join(import.meta.dirname, "rule-lines.mjs"), ...args], { encoding: "utf8" });
  const { status, stdout, stderr } = start(place("many"), place("many.jsonl"), "--marks", place("many.marks"), "--bootstrap", "100");
  assert.equal(status, 0, stderr);
  const { task, batches, freeze, parameters, ...rest } = JSON.parse(stdout);
  assert.deepEqual([task, batches[0].runs, parameters], ["zib", 24, quick]);
  assert.deepEqual(rest, JSON.parse(JSON.stringify(result)));
  assert.match(start(place("many"), place("many.jsonl"), "--task", "bqueue", "--marks", place("many.marks")).stderr, /bqueue has no rules/);
  assert.match(start(place("many"), place("many.jsonl"), "--bootstrap", "9").stderr, /--marks <folder>/);
});

test("without the explorations the script prints what it printed before them, byte for byte", () => {
  const print = (...args) => spawnSync(process.execPath, [join(import.meta.dirname, "rule-lines.mjs"), ...args, "--bootstrap", "100"], { encoding: "utf8" }).stdout;
  const task = "fizzbuzz-swap-python";
  const printed = print(place("many"), place("many.jsonl"), "--marks", place("many.marks")) + print("--task", task, place("places"), place("places.jsonl"), "--marks", place("places.marks"));
  // The digest of a freeze changes with the hour it was made at. Taken with the code as it was before.
  const digest = (text) => createHash("sha256").update(text).digest("hex");
  const bound = ["many", "places"].reduce((text, name) => text.replace(digest(readFileSync(place(`${name}.marks`, "freeze.json"))), "-"), printed);
  assert.equal(digest(bound), "075ba3f88f91dd908237c089148e12b77950691bb926107ca9feccc600b80133");
});
