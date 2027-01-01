// The profile of a program's first whole write, on figures worked out by hand, and failed against passed runs as in L6.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { PROFILE, profile } from "./file-profile.mjs";
import { batchesOf } from "./line-marks.mjs";
import { readJson, writeLines } from "./records.mjs";
import { random } from "./stats.mjs";
import { writeProgram } from "./testing/programs.mjs";

const folder = mkdtempSync(join(tmpdir(), "file-profile-"));
after(() => rmSync(folder, { recursive: true, force: true }));
const place = (...names) => join(folder, ...names);
const close = (value, expected) => assert.ok(Math.abs(value - expected) < 1e-9, `${value}, not ${expected}`);
const quick = { ...PROFILE, bootstrap: 100 };

function open(batch, outcomes, code = "hello-python") {
  writeLines(place(`${batch}.jsonl`), outcomes.map(([number, passes, more]) => ({ run: `run-${number}`, file: true, passes, failed: [], ...more })));
  return batchesOf([place(batch), place(`${batch}.jsonl`)], { task: code }).batches;
}

// Eleven tokens in three lines, and the two line breaks that the writer of the recording adds.
const FIRST = [
  [["# say", 3]],
  [["print", 1, 2, "def"], ["(", 0.5], ["\"", 0.2], ["Hi", 2, 3, "Hello"], [" #", 0.1], ["\"", 0.3], [")", 0.4]],
  [["if", 0.6], [" 7", 0.7], [":", 0.8]],
];

test("the first whole write gives the figures of a run: of all tokens, of the lines of code, by class, and the least sure tokens", () => {
  writeProgram(place("one"), 1, "hello-python", [FIRST, [[["x", 9]]]]);
  writeProgram(place("one"), 2, "hello-python", [[["x = 1"]]], { path: "/work/other.py" });
  const { runs, runs_with_a_write: written, runs_with_several_writes: several } = profile(open("one", [[1, "yes"], [2, "unknown", { file: false }]]), quick);
  assert.deepEqual([written, several, runs[1]], [1, 1, { batch: "one", run: "run-2", class: "no_file", writes: 0 }]);
  const [run] = runs;
  assert.deepEqual([run.class, run.writes, run.request, run.tokens, run.lines, run.code_lines, run.impossible_values], ["passed", 2, 1, 13, 3, 2, 0]);
  const values = [3, 0.01, 1, 0.5, 0.2, 2, 0.1, 0.3, 0.4, 0.01, 0.6, 0.7, 0.8];
  close(run.entropy.mean, values.reduce((sum, value) => sum + value) / 13);
  close(run.surprisal.mean, 2 * run.entropy.mean);
  // Sorted: 0.01 0.01 0.1 0.2 0.3 0.4 0.5 0.6 0.7 0.8 1 2 3; place 0.9 x 12 is 10.8.
  close(run.entropy.median, 0.5);
  close(run.entropy.upper_tenth, 1.8);
  assert.equal(run.entropy.largest, 3);
  close(run.off_favourite, 2 / 13);
  // Without the comment, the line breaks, and what stands from ` #` on: the look at lines takes that for a comment.
  assert.deepEqual([run.code.tokens, run.code.entropy.largest], [7, 2]);
  const counts = Object.fromEntries(Object.entries(run.by_class).map(([name, { tokens }]) => [name, tokens]));
  // The comment is a name, as the classes of a token have it; the scanner keeps the ` #` in the string.
  assert.deepEqual(counts, { names: 2, numbers: 1, keywords: 1, punctuation: 3, string: 4, other: 2 });
  assert.equal(run.by_class.string.entropy.largest, 2);
  assert.deepEqual(run.largest.map(({ text, class: name, line }) => [text, name, line]), [["# say", "names", 1], ["Hi", "string", 2], ["print", "names", 2], [":", "punctuation", 3], [" 7", "numbers", 3]]);
  assert.deepEqual(run.largest[1], { text: "Hi", class: "string", line: 2, line_text: "print(\"Hi #\")", entropy: 2, surprisal: 4, rank: 3, favourite: "Hello" });
});

test("free text stands apart from code: docstrings, comment lines and the comment at the end of a line", () => {
  const lines = [
    [["\"\"\"", 0.1], ["Reads", 9, 2], [" é", 8]],
    [["  it", 7], [".\"\"\"", 0.2]],
    [["#", 0.3], [" note", 6]],
    [["x", 1], [" =", 0.4], [" \"", 0.5], ["a", 2], ["#b", 0.6], ["\"", 0.7], [" ", 0.8], [" #", 0.9], [" why", 5]],
    [["y", 3], [" =", 0.1], [" \"\"\"", 0.2], ["text", 4], ["\"\"\"", 0.3]],
  ];
  for (const number of [1, 2]) writeProgram(place("prose"), number, "hello-python", [lines]);
  const { runs: [run], summary } = profile(open("prose", [[1, "yes"], [2, "no"]]), quick);
  assert.deepEqual([run.lines, run.code_lines, run.tokens, run.code.tokens, run.prose.tokens], [5, 2, 25, 11, 9]);
  close(run.prose.entropy.mean, (0.1 + 9 + 8 + 7 + 0.2 + 0.3 + 6 + 0.9 + 5) / 9);
  close(run.prose.surprisal.largest, 18);
  close(run.prose.off_favourite, 1 / 9);
  assert.deepEqual(Object.keys(run.prose), Object.keys(run.code));
  const counts = (classes) => Object.fromEntries(Object.entries(classes).map(([name, { tokens }]) => [name, tokens]));
  assert.deepEqual(counts(run.code_by_class), { names: 2, numbers: 0, keywords: 0, punctuation: 2, string: 7, other: 0 });
  // The figures over all tokens still hold the free text.
  assert.deepEqual(counts(run.by_class), { names: 4, numbers: 0, keywords: 0, punctuation: 4, string: 12, other: 5 });
  assert.deepEqual(run.largest.map(({ text }) => text), ["Reads", " é", "  it", " note", " why"]);
  assert.deepEqual(run.largest_in_code.map(({ text, class: name, line }) => [text, name, line]), [["text", "string", 5], ["y", "names", 5], ["a", "string", 4], ["x", "names", 4], ["\"", "string", 4]]);
  assert.deepEqual(Object.keys(run.largest_in_code[0]), Object.keys(run.largest[0]));
  assert.deepEqual(summary.all.prose.tokens, { median: 9, smallest: 9, largest: 9 });
  assert.deepEqual(summary.all.code_by_class.names.entropy.mean, { median: 2, smallest: 2, largest: 2 });
  const { names, string, punctuation } = summary.all.pooled_code_by_class;
  assert.deepEqual([names, string.tokens, string.share_of_the_largest, punctuation.share_of_the_largest], [{ tokens: 4, mean_entropy: 2, share_of_the_largest: 0.4 }, 14, 0.6, 0]);
});

test("the summary gives the median, the smallest and the largest over runs, apart by outcome, and the classes pooled", () => {
  const program = (entropy, word = "x") => [[[word, entropy], ["()", 0]]];
  [1, 2, 6].forEach((entropy, at) => writeProgram(place("three"), at + 1, "hello-python", [program(entropy, at ? "x" : "if")]));
  const { summary } = profile(open("three", [[1, "yes"], [2, "no"], [3, "no"]]), quick);
  assert.deepEqual([summary.all.runs, summary.passed.runs, summary.failed.runs, summary.undecided], [3, 1, 2, { runs: 0 }]);
  assert.deepEqual(summary.all.entropy.largest, { median: 2, smallest: 1, largest: 6 });
  assert.deepEqual(summary.failed.entropy.mean, { median: 2, smallest: 1, largest: 3 });
  // A run without a keyword has no figure for it, and a class without a token none at all.
  assert.deepEqual(summary.all.by_class.keywords.entropy.largest, { median: 1, smallest: 1, largest: 1 });
  assert.deepEqual(summary.all.by_class.string.entropy.mean, { median: null, smallest: null, largest: null });
  const { names, keywords, punctuation, string } = summary.all.pooled_by_class;
  assert.deepEqual([names.mean_entropy, keywords.mean_entropy, string.mean_entropy], [4, 1, null]);
  assert.deepEqual([names, keywords, punctuation, string].map((one) => Number(one.share_of_the_largest.toFixed(6))), [0.333333, 0.166667, 0.5, 0]);
});

test("failed and passed runs are compared by the very figures of L6, from twenty runs with five on each side on", () => {
  const next = random("whole");
  const outcomes = [];
  for (let number = 1; number <= 24; number++) {
    const fails = number % 4 === 0;
    writeProgram(place("whole"), number, "hello-python", [[Array.from({ length: 10 }, () => ["a", (fails ? 1.3 : 1) * next()])]]);
    outcomes.push([number, fails ? "no" : "yes"]);
  }
  const { whole } = profile(open("whole", outcomes), quick);
  assert.deepEqual([whole.failed, whole.passed, whole.left_out], [6, 18, {}]);
  const args = ["--task", "hello-python", place("out"), place("whole"), place("whole.jsonl"), "--bootstrap", "100", "--permutations", "10"];
  assert.equal(spawnSync(process.execPath, [join(import.meta.dirname, "whole-runs.mjs"), ...args]).status, 0);
  const { signals } = readJson(place("out", "whole-runs.json")).looks[0];
  for (const signal of ["entropy", "surprisal"]) assert.deepEqual(whole.area[signal], { area: signals[signal].auc, interval: signals[signal].interval });
  // Four failed runs are too few, and so are nineteen in all.
  const few = profile(open("whole", outcomes.map(([number, passes]) => [number, number === 4 || number === 8 ? "unknown" : passes])), quick).whole;
  assert.deepEqual([few.failed, few.passed, few.left_out, few.area, few.reason], [4, 18, { undecided: 2 }, null, "fewer than 20 runs, or than 5 on a side"]);
  assert.equal(profile(open("whole", outcomes.filter(([number]) => number > 5)), quick).whole.area, null);
});

test("the script writes one JSON object, and the profile of a game of Pong needs no option", () => {
  writeProgram(place("game"), 1, "pong", [[["<p id=", "\"a", "\">"], ["<script>"], ["let", " x", " =", " 'b", "';"], ["</script>"]]]);
  writeLines(place("game.jsonl"), [{ run: 1, file: true, loads: "yes" }]);
  const { status, stdout, stderr } = spawnSync(process.execPath, [join(import.meta.dirname, "file-profile.mjs"), place("game"), place("game.jsonl")], { encoding: "utf8" });
  assert.equal(status, 0, stderr);
  const { task, batches, runs } = JSON.parse(stdout);
  assert.deepEqual([task, batches[0].runs, runs[0].code_lines, runs[0].by_class.string.tokens], ["pong", 1, 1, 4]);
});

test("the figures of a game of Pong that were there before free text was told apart are what they were", () => {
  const lines = [["<!--", [" page", 6], " -->"], ["// out"], ["<script>"], ["//", [" ball", 5]], ["let", [" x", 1], " =", " 1", ";", " //", [" why", 4]], ["/*", [" a", 3], " */"], ["draw", "('", ["http", 2], "://", "b", "');"], ["</script>"]];
  writeProgram(place("bound"), 1, "pong", [lines]);
  writeLines(place("bound.jsonl"), [{ run: 1, file: true, loads: "yes" }]);
  const { runs: [run], summary: { all } } = profile(batchesOf([place("bound"), place("bound.jsonl")], {}).batches, quick);
  const { code_by_class: byClass, prose, largest_in_code: most, ...before } = run;
  const { code_by_class: spread, prose: spreadOfProse, pooled_code_by_class: pooled, ...summary } = all;
  // Taken with the code as it was before.
  assert.equal(createHash("sha256").update(JSON.stringify([before, summary])).digest("hex"), "28b343fa885ae55c8fb5109512573600a926b1aa9bc1bae537d17275ed56e8c3");
  // The comments inside the script alone; the address ends the scored part of its line and is no comment.
  assert.deepEqual([before.code.tokens, prose.tokens, most.map(({ text }) => text)], [8, 7, ["http", " x", "let", " =", " 1"]]);
  assert.ok(byClass && spread && spreadOfProse && pooled);
});

test("without a limit the script prints what it printed before there was one, and with it the later runs are not read", () => {
  const print = (...args) => spawnSync(process.execPath, [join(import.meta.dirname, "file-profile.mjs"), "--task", "hello-python", ...args, "--bootstrap", "100"], { encoding: "utf8" });
  // Taken with the code as it was before.
  assert.equal(createHash("sha256").update(print(place("whole"), place("whole.jsonl")).stdout).digest("hex"), "af82cc134d6a80c2e14b60e372eac4861a15518dfc3486af1158aedd6d1cd31b");
  const { stdout } = print("--until", "23", place("whole"), place("whole.jsonl"));
  const { until, batches: [{ runs }], whole } = JSON.parse(stdout);
  assert.deepEqual([until, runs, whole.failed, whole.passed], [23, 23, 4, 14]);
  writeFileSync(place("whole", "run-24", "requests.jsonl"), "{");
  assert.equal(print("--until", "23", place("whole"), place("whole.jsonl")).stdout, stdout);
});
