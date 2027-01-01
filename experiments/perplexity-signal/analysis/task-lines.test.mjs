// The lines of programs other than Pong: the writes of the task's file, the comments that end a line, the classes of the
// tokens, the marks with their rules, the marks of a machine, what is explored of few programs, and the annotators' bundle.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { taskOf } from "../tasks/tasks.mjs";
import { writesOf } from "./code-lines.mjs";
import { FAULT_LINE, explore, judge, machineMarks, scoreGames } from "./fault-line.mjs";
import { batchesOf, freezeLines, readLineMarks } from "./line-marks.mjs";
import { openTask } from "./options.mjs";
import { openRun, readJson, write, writeJson, writeLines } from "./records.mjs";
import { fileOf, writeProgram } from "./testing/programs.mjs";

const folder = mkdtempSync(join(tmpdir(), "task-lines-"));
after(() => rmSync(folder, { recursive: true, force: true }));
const quick = { ...FAULT_LINE, permutations: 50, bootstrap: 50 };
const place = (...names) => join(folder, ...names);
const openOne = (batch, code) => openRun(place(batch, "run-1"), taskOf(code));
const start = (script, ...args) => spawnSync(process.execPath, [join(import.meta.dirname, script), ...args], { encoding: "utf8" });

/** Writes the outcomes of a batch, each `[number, passes, failed, more]`, and opens it. */
function decided(batch, code, outcomes) {
  const file = place(`${batch}.jsonl`);
  writeLines(file, outcomes.map(([number, passes, failed = [], more = {}]) => ({ run: `run-${number}`, task: code, file: true, passes, failed, machine_lines: [], undecided: null, notes: {}, ...more })));
  return batchesOf([place(batch), file], { task: code }).batches;
}

test("a whole write of the task's file is found by its own name, and another file that ends in it is none", () => {
  writeProgram(place("names"), 1, "zib", [[["x = 1"]]]);
  writeProgram(place("names"), 2, "zib", [[["x = 1"]]], { path: "/work/test_zib.py" });
  writeProgram(place("names"), 3, "zib", [[["x = 1"]]], { path: "zib.py" });
  const runs = openTask(place("names"), "zib").runs;
  assert.deepEqual(runs.map((run) => writesOf(run).length), [1, 0, 1]);
});

test("the comment at the end of a line is dropped by the mark of its language", () => {
  writeProgram(place("comments"), 1, "zib", [[["x", ["=7//2", 1], [" #", 5], [" half", 5]], ["y = d", ["[\"#a\"]", 2]], [["# z", 5]]]]);
  const [{ lines }] = writesOf(openOne("comments", "zib"));
  assert.deepEqual(lines.map(({ tokens, entropy }) => [tokens, entropy]), [[2, 1], [2, 2], [0, -Infinity]]);
  writeProgram(place("bash"), 1, "hello-bash", [[["echo", [" $", 1], ["#", 2], [" ${", 1], ["#x", 3], ["}", 1]], ["echo", ["#", 4], [" #", 9]]]]);
  const [{ lines: bash }] = writesOf(openOne("bash", "hello-bash"));
  assert.deepEqual(bash.map(({ tokens, entropy }) => [tokens, entropy]), [[6, 3], [2, 4]]);
  writeProgram(place("slashes"), 1, "bqueue", [[["#include", [" <mutex>", 1]], ["x(", [");", 1], [" // why", 5]]]]);
  const [{ lines: cpp }] = writesOf(openOne("slashes", "bqueue"));
  assert.deepEqual(cpp.map(({ code, tokens, entropy, kind }) => [code, tokens, entropy, kind]), [[true, 2, 1, "import"], [true, 2, 1, "call"]]);
});

test("the classes of the tokens follow the keywords of the language, and a line knows its token of largest entropy", () => {
  writeProgram(place("classes"), 1, "zib", [[["def", [" function", 2, 2, " method"], "():"]]]);
  const [{ lines: [line] }] = writesOf(openOne("classes", "zib"));
  assert.deepEqual(Object.keys(line.classes), ["names", "keywords", "punctuation"]);
  assert.deepEqual([line.classes.names.entropy, line.classes.keywords.entropy], [2, 0.01]);
  assert.deepEqual(line.peak, { text: " function", entropy: 2, surprisal: 4, rank: 2, favourite: " method" });
});

test("a batch whose manifest names another task is refused, and one that names none is read as what it is said to be", () => {
  writeProgram(place("named"), 1, "zib", [[["x = 1"]]]);
  assert.equal(openTask(place("named"), "zib").runs[0].task.file, "zib.py");
  writeJson(place("named", "manifest.json"), { task: { code: "zib" } });
  assert.throws(() => openTask(place("named")), /is a batch of the task zib, not of pong: give --task zib/);
  writeLines(place("named.jsonl"), []);
  for (const args of [["whole-runs.mjs", place("out")], ["line-marks.mjs", place("out")], ["fault-line.mjs", place("out"), place("marks")]]) {
    const { status, stderr } = start(...args, place("named"), place("named.jsonl"));
    assert.deepEqual([status, /give --task zib/.test(stderr)], [1, true], stderr);
  }
  const { status, stderr } = start("whole-runs.mjs", "--task", "zib", place("out"), place("named"), place("named.jsonl"));
  assert.equal(status, 0, stderr);
  assert.equal(readJson(place("out", "whole-runs.json")).task, "zib");
});

const RULES = { R1: [1], R2: [], R3: [2, 1], R4: [], R5: [], R6: [] };
/** Writes marks: for each run its copy, and the answers that are given. */
function mark(name, runs) {
  for (const [run, { text = "x = 1\ny = 2", a, rules, answers = {} }] of Object.entries(runs)) {
    if (text !== null) write(place(name, `${run}.py`), text);
    if (a) writeJson(place(name, `${run}.a.json`), { run, defects: a.map((lines) => ({ lines, items: ["R1"], missing: false, sure: true, why: "x" })), note: "" });
    if (rules) writeJson(place(name, `${run}.rules.json`), { run, rules, ...answers });
  }
  return place(name);
}

test("for a task with rules, every run with a file needs its copy and its rules, and a failed one its defects too", () => {
  for (const number of [1, 2, 3, 4]) writeProgram(place("ruled"), number, "zib", [[["x = 1"], ["y = 2"]]], number === 4 ? { file: null } : {});
  const batches = decided("ruled", "zib", [[1, "no", ["R1"]], [2, "yes"], [3, "unknown"], [4, "unknown", [], { file: false }]]);
  const whole = { "run-1": { a: [[1]], rules: RULES }, "run-2": { rules: RULES }, "run-3": { rules: RULES } };
  const refused = (name, runs, why) => assert.throws(() => freezeLines(batches, mark(name, runs)), why);
  refused("m1", { ...whole, "run-3": {} }, /run-3 has a file and has no run-3\.rules\.json/);
  refused("m2", { ...whole, "run-2": { text: null, rules: RULES } }, /run-2 has a file and has no run-2\.py/);
  refused("m3", { ...whole, "run-1": { rules: RULES } }, /run-1 fails and has no run-1\.a\.json/);
  refused("m4", { ...whole, "run-2": { a: [[1]], rules: RULES } }, /does not fail: run-2\.a\.json/);
  refused("m5", { ...whole, "run-4": { rules: RULES } }, /run-4\.py, run-4\.rules\.json/);
  const { R6, ...five } = RULES;
  refused("m6", { ...whole, "run-2": { rules: five } }, /run-2: the rules have to be R1, R2, R3, R4, R5, R6/);
  refused("m7", { ...whole, "run-2": { rules: { ...RULES, R2: [3] } } }, /line 3 of R2 is not in a file of 2 lines/);
  refused("m8", { ...whole, "run-2": { rules: { ...RULES, R2: 1 } } }, /R2 has no list/);
  refused("m9", { ...whole, "run-2": { rules: RULES, answers: { run: "run-1" } } }, /the rules are of run-1/);
  const counts = freezeLines(batches, mark("right", whole));
  assert.deepEqual([counts.games, counts.rules.programs, counts.rules.R3, counts.rules.R2], [1, 3, { programs: 3, lines: 6 }, { programs: 0, lines: 0 }]);
  const { marks, rules } = readLineMarks(batches, place("right"));
  assert.deepEqual([[...marks.keys()], [...rules.keys()], rules.get("run-2").rules.R3], [["run-1"], ["run-1", "run-2", "run-3"], [1, 2]]);
  writeJson(place("right", "run-2.rules.json"), { run: "run-2", rules: { ...RULES, R2: [1] } });
  assert.throws(() => readLineMarks(batches, place("right")), /changed after the freeze: run-2\.rules\.json/);
});

test("the five places of a small program are marked in every run with a file, and no fault is needed when none fails", () => {
  for (const number of [1, 2]) writeProgram(place("places"), number, "fizzbuzz-swap-python", [[["x = 1"], ["y = 2"]]]);
  const batches = decided("places", "fizzbuzz-swap-python", [[1, "yes"], [2, "yes"]]);
  const places = { count: [1], both: [], first: [2, 1], second: [2], number: [] };
  const { count, ...four } = places;
  assert.throws(() => freezeLines(batches, mark("p1", { "run-1": { rules: places }, "run-2": { rules: four } })), /run-2: the rules have to be count, both, first, second, number/);
  const folderOf = mark("p2", { "run-1": { rules: places }, "run-2": { rules: places } });
  const counts = freezeLines(batches, folderOf);
  assert.deepEqual([counts.games, counts.rules], [0, { programs: 2, count: { programs: 2, lines: 2 }, both: { programs: 0, lines: 0 }, first: { programs: 2, lines: 4 }, second: { programs: 2, lines: 2 }, number: { programs: 0, lines: 0 } }]);
  assert.deepEqual(readLineMarks(batches, folderOf).rules.get("run-1").rules, { ...places, first: [1, 2] });
  const failed = decided("places", "fizzbuzz-swap-python", [[1, "no", ["habit"]], [2, "yes"]]);
  assert.throws(() => freezeLines(failed, folderOf), /run-1 fails and has no run-1\.a\.json/);
});

/** Ten assignments, whose third has the given entropy. */
const assignments = (entropy) => Array.from({ length: 10 }, (_, at) => [[`value${at} =`, at === 2 ? entropy : 0.1 + at / 100], ` f${at}()`, ";"]);

test("the lines that a machine named are events without an annotator, and few programs give their own areas and no pooled one", () => {
  const entropies = [5, 5, 0.01];
  entropies.forEach((entropy, at) => writeProgram(place("machine"), at + 1, "bqueue", [assignments(entropy)]));
  writeProgram(place("machine"), 4, "bqueue", [assignments(1)]);
  const batches = decided("machine", "bqueue", [[1, "no", ["sanitizer"], { machine_lines: [3] }], [2, "no", ["sanitizer"], { machine_lines: [3, 10] }], [3, "no", ["sanitizer"], { machine_lines: [3] }], [4, "no", ["close_keeps_items"]]]);
  const scores = scoreGames(batches, machineMarks(batches), quick);
  const result = judge(scores, quick);
  assert.deepEqual(scores.games.map(({ a }) => a.events.map(({ line }) => line)), [[3], [3, 10], [3], []]);
  const found = explore(scores, result, quick);
  assert.deepEqual([found.failed, found.with_an_event], [4, 3]);
  // Of ten lines the fifth is two: the third line and the last in the first two programs, the last two in the third.
  // By chance a program with one event has it there in 2 of 10 draws, and one with two misses both with 8/10 x 7/9.
  assert.deepEqual([found.top_fifth.entropy.hits, found.top_fifth.entropy.by_chance.toFixed(9)], [2, (0.2 + (1 - 56 / 90) + 0.2).toFixed(9)]);
  assert.equal(found.top_fifth.entropy.by_chance, result.top_fifth.entropy.by_chance);
  assert.deepEqual([found.T1.programs, found.T1.entropy, found.T1.reason], [3, { area: null, interval: null }, "fewer than 20 programs"]);
  // In run 2 both events are above the eight lines that the machine did not name.
  assert.deepEqual(found.T1.by_program, [{ run: "run-1", lines: 1, entropy: 1, surprisal: 1 }, { run: "run-2", lines: 2, entropy: 1, surprisal: 1 }, { run: "run-3", lines: 1, entropy: 0, surprisal: 0 }]);
  const all = explore(scores, result, { ...quick, least_games: 3 });
  assert.equal(all.T1.entropy.area, result.looks[0].signals.entropy.auc);
});

test("the script takes the machine's lines in the place of a marks folder, and explores beside what it says without", () => {
  const args = ["--task", "bqueue", "--machine", place("plain"), place("machine"), place("machine.jsonl"), "--bootstrap", "50", "--permutations", "50"];
  const plain = start("fault-line.mjs", ...args);
  assert.equal(plain.status, 0, plain.stderr);
  const explored = start("fault-line.mjs", "--explore", ...args.with(3, place("explored")));
  assert.ok(explored.stdout.startsWith(plain.stdout) && /^Explored, entropy: 2 of the 3 failed programs with an event line \(4 failed\)/m.test(explored.stdout), explored.stdout);
  const [before, { explore: found, ...rest }] = ["plain", "explored"].map((name) => readJson(place(name, "fault-line.json")));
  assert.deepEqual(rest, before);
  assert.deepEqual([before.task, before.marked_by, before.freeze, found.failed], ["bqueue", "machine_lines", null, 4]);
  // An outcome that says nothing of a machine has no such lines.
  writeProgram(place("pong"), 1, "pong", [[["<script>"], ["x"]]]);
  writeLines(place("pong.jsonl"), [{ run: 1, file: true, loads: "no" }]);
  assert.match(start("fault-line.mjs", "--machine", place("none"), place("pong"), place("pong.jsonl")).stderr, /run-1 has no machine_lines/);
});

test("the annotators of the lines are given the prompt, the file, its numbered lines and what the check found, and no value", () => {
  const wrong = [{ program: "R1-1", timeout: false, status: 0, signal: null, printed: "-5", said: "" }];
  for (const number of [1, 2]) writeProgram(place("given"), number, "zib", [[[["x = 1", 0.123456]], ["y"]]]);
  decided("given", "zib", [[1, "no", ["R1"], { notes: { programs: 24, wrong } }], [2, "yes"]]);
  const made = start("blind-bundle.mjs", "--task", "zib", "--outcomes", place("given.jsonl"), place("given"), place("bundle"));
  assert.equal(made.status, 0, made.stderr);
  assert.deepEqual(readdirSync(place("bundle")), ["run-1", "run-2"]);
  assert.deepEqual(readdirSync(place("bundle", "run-1")).sort(), ["HOW-TO-MARK-LINES.md", "found.json", "prompt.txt", "run-1.numbered.txt", "run-1.py"]);
  const read = (name) => readFileSync(place("bundle", "run-1", name), "utf8");
  assert.match(read("prompt.txt"), /^Write an interpreter for the Zib language/);
  assert.deepEqual([read("run-1.py"), read("run-1.numbered.txt")], ["x = 1\ny", "1  x = 1\n2  y\n"]);
  const found = readJson(place("bundle", "run-1", "found.json"));
  assert.deepEqual([found.failed, found.notes.wrong[0].case, found.notes.wrong[0].printed], [["R1"], "R1-1", "-5"]);
  assert.ok(found.notes.wrong[0].expected.length && found.notes.wrong[0].program.length);
  assert.ok(!("machine_lines" in found));
  assert.doesNotMatch(read("found.json"), /0\.12|entropy|logprob/);
  // A program without rules is marked only when it fails; the expected output of an obvious one is known.
  for (const number of [1, 2]) writeProgram(place("hello"), number, "hello-python", [[["print('Hello')"]]]);
  decided("hello", "hello-python", [[1, "no", ["output"], { notes: { printed: "Hello" } }], [2, "yes"]]);
  assert.equal(start("blind-bundle.mjs", "--task", "hello-python", "--outcomes", place("hello.jsonl"), place("hello"), place("hello-bundle")).status, 0);
  assert.ok(!existsSync(place("hello-bundle", "run-2")));
  assert.deepEqual(readJson(place("hello-bundle", "run-1", "found.json")).notes, { expected: ["Hello, World!"], printed: "Hello" });
});

test("the annotators of the places get every program with a file, and the output that was expected when it printed the usual one", () => {
  for (const number of [1, 2]) writeProgram(place("habit"), number, "fizzbuzz-down-python", [[["x = 1"]]]);
  decided("habit", "fizzbuzz-down-python", [[1, "no", ["habit"], { notes: { printed: "1" } }], [2, "yes"]]);
  const made = start("blind-bundle.mjs", "--task", "fizzbuzz-down-python", "--outcomes", place("habit.jsonl"), place("habit"), place("habit-bundle"));
  assert.equal(made.status, 0, made.stderr);
  assert.deepEqual(readdirSync(place("habit-bundle")), ["run-1", "run-2"]);
  const { failed, notes } = readJson(place("habit-bundle", "run-1", "found.json"));
  assert.deepEqual([failed, notes.expected.length, notes.expected[0], notes.printed], [["habit"], 100, "Buzz", "1"]);
});

test("the writer of these recordings gives the text that it is given", () => assert.equal(fileOf([["a", ["b", 1]], ["c"]]), "ab\nc"));
