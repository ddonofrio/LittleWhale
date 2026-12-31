// The sixth look, on small run folders written here: what enters it, what is scored, and its three words.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { NOISE, TOO_FEW, VERDICT, VISIBLE } from "./looks.mjs";
import { openBatch, readJson, readLines, requestFolder, write, writeJson, writeLines } from "./records.mjs";
import { random } from "./stats.mjs";
import { WHOLE_RUNS, classOf, judgeRuns, readOutcomes, scoreRuns } from "./whole-runs.mjs";

const folder = mkdtempSync(join(tmpdir(), "whole-runs-"));
after(() => rmSync(folder, { recursive: true, force: true }));
const quick = { ...WHOLE_RUNS, permutations: 400, bootstrap: 400 };
const close = (value, expected) => assert.ok(Math.abs(value - expected) < 1e-9, `${value}, not ${expected}`);

const call = (name, args) => ({ function: { name, arguments: JSON.stringify(args) } });
const writing = call("write", { file_path: "/work/pong.html", content: "<html>\nPong\n</html>" });
const reading = call("read", { file_path: "/work/pong.html" });

/** Writes a run of the given replies `{calls, values}`; a value is the surprisal of one token of a call, its entropy half of that. */
function writeRun(batch, number, replies) {
  const run = join(folder, batch, `run-${number}`);
  writeLines(join(run, "requests.jsonl"), replies.map((_, index) => ({ n: index + 1, path: "/v1/chat/completions", agent: "builder", extends: null })));
  replies.forEach(({ calls, values }, index) => {
    const request = join(run, "requests", requestFolder(index + 1));
    const token = (surprisal, phase, i) => ({ i, id: 7, bytes: [97], logprob: -surprisal, entropy: surprisal / 2, margin: 1, rank: 1, phase, top: [{ id: 7, logprob: -surprisal }] });
    writeJson(join(request, "request.json"), { messages: [{ role: "user", content: "x" }] });
    write(join(request, "response.sse"), [...calls.map((one, at) => `data: ${JSON.stringify({ choices: [{ delta: { tool_calls: [{ index: at, ...one }] } }] })}\n\n`), "data: [DONE]\n\n"].join(""));
    // The thought is as uncertain as can be, so a score that takes it in is found out.
    if (values) writeLines(join(request, "generated.jsonl"), [token(50, "thinking", 0), ...values.map((value, at) => token(value, "tool_call", at + 1)), token(50, "end", values.length + 1)]);
  });
}
const oneWrite = (values) => [{ calls: [writing], values }];

const yes = { loads: "yes", ball_moves: "yes" };
const no = { loads: "yes", ball_moves: "no" };
const judge = (scores) => judgeRuns(scores, quick);
const scoresOf = (...pairs) => scoreRuns(pairs.map(([batch, outcomes]) => {
  const runs = openBatch(join(folder, batch));
  writeLines(join(folder, `${batch}.jsonl`), outcomes);
  return { batch, runs, outcomes: readOutcomes(join(folder, `${batch}.jsonl`), runs) };
}), quick);

/** A batch where two runs of five fail; `valuesOf(failed, next)` gives the surprisals of the tokens of the call. */
function writeMixed(batch, runs, valuesOf) {
  const next = random(batch);
  return Array.from({ length: runs }, (_, index) => {
    const failed = index % 5 < 2;
    writeRun(batch, index + 1, oneWrite(valuesOf(failed, next)));
    return { run: `run-${index + 1}`, ...(failed ? no : yes) };
  });
}
const values = (count, scale, next) => Array.from({ length: count }, () => scale * next());

test("an outcome has the class its items give it, whatever they are called", () => {
  assert.equal(classOf(undefined), "no_outcome");
  assert.equal(classOf({ run: 1, file: false }), "no_file");
  assert.equal(classOf({ run: 1, file: false, loads: "no" }), "no_file");
  assert.equal(classOf({ run: 1, file: true, first_error: "none" }), "no_file");
  assert.equal(classOf({ run: 1, file: true, ...yes, first_error: "no such thing" }), "passed");
  assert.equal(classOf({ run: 1, an_item_nobody_expected: "no", loads: "unknown" }), "failed");
  assert.equal(classOf({ run: 1, loads: "yes", an_item_nobody_expected: "unknown" }), "undecided");
});

test("failed runs written with more uncertain tokens are visible", () => {
  const look = judge(scoresOf(["effect", writeMixed("effect", 100, (failed, next) => values(30 + Math.floor(20 * next()), (failed ? 1.5 : 1) * (0.8 + 0.4 * next()), next))]));
  assert.equal(look.verdict, VISIBLE, JSON.stringify(look, null, 1));
  assert.deepEqual([look.look, look.events, look.controls, look.thresholds], ["L6", 40, 60, VERDICT]);
  for (const signal of Object.values(look.signals)) {
    assert.ok(signal.auc > 0.8 && signal.interval[0] > 0.5 && signal.interval[0] < signal.auc && signal.interval[1] > signal.auc);
    close(signal.p, 1 / 401);
    assert.equal(signal.opposite_direction, false);
    assert.deepEqual(Object.keys(signal.by_group), ["run-1 to run-34", "run-35 to run-67", "run-68 to run-100"]);
  }
  assert.equal(look.baseline.at_least_as_large_as_the_signals, false);
});

test("values that know nothing of the outcome are noise", () => {
  const look = judge(scoresOf(["none", writeMixed("none", 100, (_, next) => values(40, 0.8 + 0.4 * next(), next))]));
  assert.equal(look.verdict, NOISE, JSON.stringify(look, null, 1));
  assert.ok(Object.values(look.signals).every(({ p }) => p > 0.01));
});

test("a clear difference over fewer than 30 failed runs is not enough events, and its figures are there", () => {
  const look = judge(scoresOf(["few", writeMixed("few", 20, (failed, next) => values(20, failed ? 3 : 1, next))]));
  assert.deepEqual([look.verdict, look.events, look.controls], [TOO_FEW, 8, 12]);
  assert.deepEqual(look.signals.surprisal.auc, 1);
  assert.ok(look.signals.surprisal.p < 0.01 && look.baseline.interval.length === 2);
});

test("length alone never makes the look visible, and the baseline says that it does as well as the signals", () => {
  const look = judge(scoresOf(["length", writeMixed("length", 100, (failed) => new Array(failed ? 40 : 20).fill(1))]));
  assert.equal(look.verdict, NOISE);
  close(look.baseline.auc, 1);
  close(look.signals.entropy.auc, 0.5);
  assert.equal(look.baseline.at_least_as_large_as_the_signals, true);
  // A signal that is as good is no better than the length, but the verdict is still the signals' own.
  const both = judge(scoresOf(["both", writeMixed("both", 100, (failed) => new Array(failed ? 40 : 20).fill(failed ? 2 : 1))]));
  assert.equal(both.verdict, VISIBLE);
  assert.equal(both.baseline.at_least_as_large_as_the_signals, true);
});

test("the area counts each pair of a failed and a passed run once, a tie as one half", () => {
  const run = (number, group, score) => ({ run: `run-${number}`, class: group, tokens: 10 - score, signals: { surprisal: score, entropy: -score } });
  const look = judge([run(1, "failed", 3), run(2, "failed", 1), run(3, "passed", 1), run(4, "passed", 2), run(5, "passed", 0)]);
  // 3 is above all three; 1 ties with 1, is below 2 and above 0.
  close(look.signals.surprisal.auc, 4.5 / 6);
  close(look.signals.entropy.auc, 1.5 / 6);
  assert.deepEqual([look.signals.surprisal.opposite_direction, look.signals.entropy.opposite_direction], [false, true]);
  // The first group has failed runs only and the others passed runs only, so none has an area.
  assert.deepEqual(look.signals.surprisal.by_group, { "run-1 to run-2": null, "run-3 to run-4": null, "run-5 to run-5": null });
});

test("runs without a clear outcome or without the call are left out and counted", () => {
  for (let number = 1; number <= 6; number++) writeRun("left", number, oneWrite([1, 2]));
  writeRun("left", 7, [{ calls: [reading, call("edit", { file_path: "pong.html", old_string: "a", new_string: "b" }), call("write", { file_path: "notes.md", content: "pong.html" })], values: [1] }]);
  writeRun("left", 8, [{ calls: [writing], values: null }]);
  writeRun("left", 9, [{ calls: [{ function: { name: "write", arguments: '{"file_path":"pong.html","content":"<ht' } }], values: [1] }]);
  // A surprisal below zero is a probability above one: the values of that run cannot be trusted.
  writeRun("left", 10, oneWrite([1, -1, 2]));
  const scores = scoresOf(["left", [
    { run: 1, ...no }, { run: "run-2", ...yes }, { run: 3, loads: "yes", ball_moves: "unknown" }, { run: 4, file: false }, { run: 5, file: true, console: "nothing" },
    { run: 7, ...yes }, { run: 8, ...no }, { run: 9, ...no }, { run: 10, ...no },
  ]]);
  const look = judge(scores);
  assert.deepEqual([look.events, look.controls, look.left_out], [1, 1, { undecided: 1, no_file: 2, no_outcome: 1, no_call: 3, impossible_values: 1 }]);
  assert.equal(scores.length, 10);
  assert.deepEqual(scores[7], { batch: "left", run: "run-8", class: "failed", request: null, tokens: null, signals: null, impossible: null });
  assert.deepEqual([scores[0].impossible, scores[9].impossible], [0, 1]);
});

test("without a passed run there is nothing to compare", () => {
  const look = judge([{ run: "run-1", class: "failed", tokens: 1, signals: { surprisal: 1, entropy: 1 } }]);
  assert.deepEqual([look.verdict, look.events, look.controls, look.signals, look.baseline], [TOO_FEW, 1, 0, {}, null]);
});

test("the tokens scored are those of the calls of the last reply that wrote the file", () => {
  writeRun("twice", 1, [{ calls: [writing], values: [9, 9, 9] }, { calls: [reading, writing], values: [0, 1, 2, 3, 4] }, { calls: [reading], values: [7] }]);
  const [score] = scoresOf(["twice", [{ run: 1, ...yes }]]);
  assert.deepEqual([score.request, score.tokens], [2, 5]);
  close(score.signals.surprisal, 3.6);
  close(score.signals.entropy, 1.8);
});

test("a run name in two batches is refused, and so is an outcome of no run or a second one", () => {
  for (const batch of ["one", "two"]) writeRun(batch, 1, oneWrite([1]));
  assert.throws(() => scoresOf(["one", []], ["two", []]), /run-1 is in two batches, one and two/);
  assert.throws(() => scoresOf(["one", [{ run: 2, ...yes }]]), /run-2, which is no run/);
  assert.throws(() => scoresOf(["one", [{ run: 1, ...yes }, { run: "run-1", ...no }]]), /two lines for run-1/);
});

test("the script reads several batches, writes both files, and repeats itself", () => {
  const outcomes = [[1, no], [2, yes], [31, no], [32, yes]];
  for (const [number] of outcomes) writeRun(number > 30 ? "third" : "second", number, oneWrite([number, 1]));
  for (const batch of ["second", "third"]) writeLines(join(folder, `${batch}.outcomes.jsonl`), outcomes.filter(([number]) => number > 30 === (batch === "third")).map(([run, items]) => ({ run, ...items })));
  const start = (out, ...more) => spawnSync(process.execPath, [join(import.meta.dirname, "whole-runs.mjs"), join(folder, out), join(folder, "second"), join(folder, "second.outcomes.jsonl"), ...more], { encoding: "utf8" });
  const third = [join(folder, "third"), join(folder, "third.outcomes.jsonl")];
  const result = start("out", ...third, "--bootstrap", "50", "--permutations", "50");
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /^L6 not enough events \(2 failed runs, 2 passed\)/);
  const look = readJson(join(folder, "out", "whole-runs.json"));
  assert.deepEqual(look.parameters, { ...WHOLE_RUNS, bootstrap: 50, permutations: 50 });
  assert.deepEqual(look.batches.map(({ sha256, ...batch }) => batch), [{ batch: "second", outcomes: "second.outcomes.jsonl", runs: 2 }, { batch: "third", outcomes: "third.outcomes.jsonl", runs: 2 }]);
  assert.match(look.batches[0].sha256, /^[0-9a-f]{64}$/);
  assert.deepEqual(readLines(join(folder, "out", "whole-runs.scores.jsonl")).map(({ batch, run }) => [batch, run]), [["second", "run-1"], ["second", "run-2"], ["third", "run-31"], ["third", "run-32"]]);
  start("again", ...third, "--bootstrap", "50", "--permutations", "50");
  assert.deepEqual(readJson(join(folder, "again", "whole-runs.json")), look);
  const alone = start("refused", third[0]);
  assert.equal(alone.status, 1);
  assert.match(alone.stderr, /its outcomes file after it/);
  assert.ok(!existsSync(join(folder, "refused")));
});
