// The looks at whole runs, on small run folders written here: what enters each, what is scored, and the three words.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { NOISE, TOO_FEW, VERDICT, VISIBLE } from "./looks.mjs";
import { openBatch, readJson, readLines, requestFolder, write, writeJson, writeLines } from "./records.mjs";
import { random } from "./stats.mjs";
import { WHOLE_RUNS, classOf, judgeRuns, judgeSides, readOutcomes, scoreRuns } from "./whole-runs.mjs";

const folder = mkdtempSync(join(tmpdir(), "whole-runs-"));
after(() => rmSync(folder, { recursive: true, force: true }));
const quick = { ...WHOLE_RUNS, permutations: 400, bootstrap: 400 };
const close = (value, expected) => assert.ok(Math.abs(value - expected) < 1e-9, `${value}, not ${expected}`);

const call = (name, args) => ({ function: { name, arguments: JSON.stringify(args) } });
const writing = call("write", { file_path: "/work/pong.html", content: "<html>\nPong\n</html>" });
const reading = call("read", { file_path: "/work/pong.html" });

/**
 * Writes a run of the given replies `{calls, values}`; a value is the surprisal of one token of a call, its entropy half
 * of that. `from` is the request a reply's own goes on from, with that one's reply and its result unless it asks `again`
 * with the same messages; `tools` are those it offered, and `back` the calls that it sends back as that reply's.
 */
function writeRun(batch, number, replies) {
  const run = join(folder, batch, `run-${number}`);
  writeLines(join(run, "requests.jsonl"), replies.map(({ from = null, tools = ["read", "edit", "write"] }, index) => ({ n: index + 1, path: "/v1/chat/completions", agent: "builder", extends: from, tools })));
  const sent = [];
  replies.forEach(({ calls, values, from = null, again = false, back = [] }, index) => {
    const request = join(run, "requests", requestFolder(index + 1));
    const token = (surprisal, phase, i) => ({ i, id: 7, bytes: [97], logprob: -surprisal, entropy: surprisal / 2, margin: 1, rank: 1, phase, top: [{ id: 7, logprob: -surprisal }] });
    sent.push([...(from ? sent[from - 1] : [{ role: "user", content: "x" }]), ...(from && !again ? [{ role: "assistant", content: "", ...(back.length ? { tool_calls: back } : {}) }, { role: "tool", content: "result" }] : [])]);
    writeJson(join(request, "request.json"), { messages: sent[index] });
    write(join(request, "response.sse"), [...calls.map((one, at) => `data: ${JSON.stringify({ choices: [{ delta: { tool_calls: [{ index: at, ...one }] } }] })}\n\n`), "data: [DONE]\n\n"].join(""));
    // The thought is as uncertain as can be, so a score that takes it in is found out.
    if (values) writeLines(join(request, "generated.jsonl"), [token(50, "thinking", 0), ...values.map((value, at) => token(value, "tool_call", at + 1)), token(50, "end", values.length + 1)]);
  });
}
const oneWrite = (values) => [{ calls: [writing], values }];

const yes = { loads: "yes", ball_moves: "yes" };
const no = { loads: "yes", ball_moves: "no" };
const looksOf = (scores) => Object.fromEntries(judgeRuns(scores, quick).map((look) => [look.look, look]));
const judge = (scores) => looksOf(scores).L6;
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
  // The file is there and no item was decided: the run wrote its file, so it is no run without one.
  assert.equal(classOf({ run: 1, file: true, first_error: "none" }), "undecided");
  assert.equal(classOf({ run: 1, first_error: "none" }), "no_file");
  assert.equal(classOf({ run: 1, file: true, ...yes, first_error: "no such thing" }), "passed");
  assert.equal(classOf({ run: 1, an_item_nobody_expected: "no", loads: "unknown" }), "failed");
  assert.equal(classOf({ run: 1, loads: "yes", an_item_nobody_expected: "unknown" }), "undecided");
});

test("failed runs written with more uncertain tokens are visible", () => {
  const look = judge(scoresOf(["effect", writeMixed("effect", 100, (failed, next) => values(30 + Math.floor(20 * next()), (failed ? 1.5 : 1) * (0.8 + 0.4 * next()), next))]));
  assert.equal(look.verdict, VISIBLE, JSON.stringify(look, null, 1));
  assert.deepEqual([look.look, look.events, look.controls], ["L6", 40, 60]);
  for (const signal of Object.values(look.signals)) {
    assert.ok(signal.auc > 0.8 && signal.interval[0] > 0.5 && signal.interval[0] < signal.auc && signal.interval[1] > signal.auc);
    close(signal.p, 1 / 401);
    assert.equal(signal.opposite_direction, false);
    assert.deepEqual(Object.keys(signal.by_group), ["run-1 to run-34", "run-35 to run-67", "run-68 to run-100"]);
  }
  assert.equal(look.baseline.at_least_as_far_from_one_half_as_the_signals, false);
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
  assert.deepEqual([look.baseline.at_least_as_far_from_one_half_as_the_signals, look.baseline.opposite_direction], [true, false]);
  // Length tells as much when the failed runs are the shorter ones: the area is then as far below one half.
  const shorter = judge(scoresOf(["shorter", writeMixed("shorter", 100, (failed) => new Array(failed ? 20 : 40).fill(1))]));
  close(shorter.baseline.auc, 0);
  assert.deepEqual([shorter.verdict, shorter.baseline.at_least_as_far_from_one_half_as_the_signals, shorter.baseline.opposite_direction], [NOISE, true, true]);
  // A signal that is as good is no better than the length, but the verdict is still the signals' own.
  const both = judge(scoresOf(["both", writeMixed("both", 100, (failed) => new Array(failed ? 40 : 20).fill(failed ? 2 : 1))]));
  assert.equal(both.verdict, VISIBLE);
  assert.equal(both.baseline.at_least_as_far_from_one_half_as_the_signals, true);
});

test("the area counts each pair of a failed and a passed run once, a tie as one half", () => {
  const run = (number, group, score) => ({ run: `run-${number}`, group, tokens: 10 - score, signals: { surprisal: score, entropy: -score } });
  const runs = [run(1, "failed", 3), run(2, "failed", 1), run(3, "passed", 1), run(4, "passed", 2), run(5, "passed", 0)];
  const look = judgeSides("L6", ...["failed", "passed"].map((group) => runs.filter((one) => one.group === group)), quick);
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
  assert.deepEqual([look.events, look.controls, look.left_out], [1, 1, { undecided: 2, no_file: 1, no_outcome: 1, no_call: 3, impossible_values: 1 }]);
  assert.equal(scores.length, 10);
  assert.deepEqual([scores[7].batch, scores[7].run, scores[7].class], ["left", "run-8", "failed"]);
  assert.deepEqual(scores[7].L6, { left_out: "no_call", request: null, tokens: null, signals: null, impossible: null });
  assert.deepEqual([scores[0].L6.impossible, scores[9].L6.impossible], [0, 1]);
});

test("without a passed run there is nothing to compare", () => {
  writeRun("lone", 1, oneWrite([1]));
  const look = judge(scoresOf(["lone", [{ run: 1, ...no }]]));
  assert.deepEqual([look.verdict, look.events, look.controls, look.signals, look.baseline], [TOO_FEW, 1, 0, {}, null]);
});

test("the tokens scored are those of the calls of the last reply that wrote the file", () => {
  writeRun("twice", 1, [{ calls: [writing], values: [9, 9, 9] }, { calls: [reading, writing], values: [0, 1, 2, 3, 4] }, { calls: [reading], values: [7] }]);
  const [{ L6: score }] = scoresOf(["twice", [{ run: 1, ...yes }]]);
  assert.deepEqual([score.request, score.tokens], [2, 5]);
  close(score.signals.surprisal, 3.6);
  close(score.signals.entropy, 1.8);
});

test("a call that arrives in pieces, its arguments over several lines, is read as one call", () => {
  writeRun("pieces", 1, [{ calls: [reading], values: [1, 2] }, { calls: [reading], values: [3], from: 1 }]);
  const piece = (index, part) => `data: ${JSON.stringify({ choices: [{ delta: { tool_calls: [{ index, function: part }] } }] })}\n\n`;
  // The second call begins before the first one ends, and the arguments of the first have line breaks between their fields.
  write(join(folder, "pieces", "run-1", "requests", requestFolder(1), "response.sse"), [
    piece(0, { name: "write" }), piece(0, { arguments: '{\n  "file_path": "/work/pong.html",' }), piece(1, { name: "read", arguments: '{"file_path":' }),
    piece(0, { arguments: '\n  "content": "<html>\\nPong\\n</html>"\n}' }), piece(1, { arguments: '"notes.md"}' }), "data: [DONE]\n\n",
  ].join(""));
  const [{ L6, L8 }] = scoresOf(["pieces", [{ run: 1, ...yes }]]);
  assert.deepEqual([L6.left_out, L6.request, L6.tokens], [null, 1, 2]);
  // Both calls are of tools the request offered, so the run does not begin with a wrong call.
  assert.equal(L8.left_out, "no_wrong_call");
});

test("a call that the server could not read and the harness carried out is found in the next request", () => {
  // The stream of the first reply holds no call, and the next request sends the write back as that reply's call.
  writeRun("repaired", 1, [{ calls: [], values: [1, 2, 3] }, { calls: [reading], values: [9], from: 1, back: [writing] }]);
  // Nothing goes on from the reply, so nobody says what was carried out.
  writeRun("repaired", 2, [{ calls: [], values: [1, 2, 3] }]);
  // The stream has a call of its own: that one counts, whatever is sent back.
  writeRun("repaired", 3, [{ calls: [reading], values: [1] }, { calls: [reading], values: [9], from: 1, back: [writing] }]);
  // What is sent back was cut, or is no write of the file.
  writeRun("repaired", 4, [{ calls: [], values: [1] }, { calls: [reading], values: [9], from: 1, back: [{ function: { name: "write", arguments: '{"file_path":"pong.html","content":"<ht' } }, reading] }]);
  const scores = scoresOf(["repaired", [1, 2, 3, 4].map((run) => ({ run, ...yes }))]);
  assert.deepEqual(scores.map(({ L6 }) => [L6.left_out, L6.request, L6.tokens]), [[null, 1, 3], ["no_call", null, null], ["no_call", null, null], ["no_call", null, null]]);
});

const wrong = call("write_file", { path: "pong.html", content: "Pong" });
/** A run that begins with a wrong call and goes on from its error; the first two replies have the given surprisals. */
const startsWrong = (first, second, ...later) => [{ calls: [wrong], values: first }, { calls: [reading], values: second, from: 1 }, ...later];

/** A batch where `share` runs of ten end without the file; `scaleOf(lost)` gives how uncertain the first two replies are. */
function writeLost(batch, runs, share, scaleOf) {
  const next = random(batch);
  return Array.from({ length: runs }, (_, index) => {
    const lost = index % 10 < share;
    writeRun(batch, index + 1, startsWrong(...scaleOf(lost).map((scale) => values(30, scale * (0.8 + 0.4 * next()), next)), ...(lost ? [] : oneWrite(values(10, 1, next)))));
    return { run: index + 1, ...(lost ? { file: false } : index % 10 === 9 ? no : yes) };
  });
}

test("a difference in the reply to the error is visible in L7 alone, and one in the first reply in L8 alone", () => {
  const cases = { "at-the-error": [(lost) => [1, lost ? 1.6 : 1], "L7", "L8"], "at-the-start": [(lost) => [lost ? 1.6 : 1, 1], "L8", "L7"] };
  for (const [batch, [scaleOf, seen, unseen]] of Object.entries(cases)) {
    const looks = looksOf(scoresOf([batch, writeLost(batch, 100, 4, scaleOf)]));
    assert.deepEqual([looks[seen].verdict, looks[unseen].verdict], [VISIBLE, NOISE], JSON.stringify(looks, null, 1));
    for (const name of [seen, unseen]) assert.deepEqual([looks[name].events, looks[name].controls], [40, 60]);
    assert.ok(Object.values(looks[seen].signals).every(({ auc, p }) => auc > 0.8 && p < 0.01));
  }
});

test("few runs without the file are not enough events for L7 and L8, while L6 is judged by its own", () => {
  const next = random("own");
  const outcomes = Array.from({ length: 80 }, (_, index) => {
    const kind = ["lost", "failed", "failed", "passed"][index % 8 === 4 ? 3 : index % 4];
    const scale = kind === "failed" ? 2 : 1;
    writeRun("own", index + 1, startsWrong(values(20, kind === "lost" ? 3 : 1, next), values(20, kind === "lost" ? 3 : 1, next), ...(kind === "lost" ? [] : oneWrite(values(20, scale, next)))));
    return { run: index + 1, ...{ lost: { file: false }, failed: no, passed: yes }[kind] };
  });
  const { L6, L7, L8 } = looksOf(scoresOf(["own", outcomes]));
  assert.deepEqual([L6.verdict, L6.events, L6.controls, L6.left_out.no_file], [VISIBLE, 40, 30, 10]);
  for (const look of [L7, L8]) {
    assert.deepEqual([look.verdict, look.events, look.controls], [TOO_FEW, 10, 70]);
    assert.ok(look.signals.surprisal.auc > 0.9 && look.baseline.interval.length === 2);
  }
});

test("only runs that begin with a wrong call enter L7 and L8, any game is a control, and what is missing is counted", () => {
  writeRun("lead", 1, startsWrong([1, 2], [1, 2]));
  writeRun("lead", 2, startsWrong([1, 2], [1, 2], ...oneWrite([1, 2])));
  // The first reply calls offered tools only; a wrong call that comes later does not count.
  writeRun("lead", 3, [{ calls: [reading, writing], values: [1] }, { calls: [wrong], values: [1], from: 1 }]);
  writeRun("lead", 4, [{ calls: [], values: [1] }, { calls: [reading], values: [1], from: 1 }]);
  // Nothing goes on from the first request: there is no other, or the other begins a conversation of its own.
  writeRun("lead", 5, [{ calls: [reading, wrong], values: [1] }]);
  writeRun("lead", 6, [{ calls: [wrong], values: [1] }, ...oneWrite([1])]);
  writeRun("lead", 7, startsWrong([1], null));
  writeRun("lead", 8, startsWrong(null, [1]));
  writeRun("lead", 9, startsWrong([1, -1], [1]));
  writeRun("lead", 10, startsWrong([1], [1]));
  writeRun("lead", 11, startsWrong([1], [1]));
  const scores = scoresOf(["lead", [
    { run: 1, file: false }, { run: 2, ...no }, { run: 3, ...yes }, { run: 4, file: false }, { run: 5, file: false }, { run: 6, ...yes }, { run: 7, file: false },
    { run: 8, ...yes }, { run: 9, file: false }, { run: 11, loads: "unknown" },
  ]]);
  const { L6, L7, L8 } = looksOf(scores);
  assert.deepEqual(L7.left_out, { no_outcome: 1, no_wrong_call: 2, no_reply: 3, impossible_values: 0 });
  assert.deepEqual(L8.left_out, { no_outcome: 1, no_wrong_call: 2, no_reply: 1, impossible_values: 1 });
  // Events: 1, 9 in L7, and 1, 5, 7 in L8. Controls: 2, 8, 11 in L7, and 2, 6, 11 in L8.
  assert.deepEqual([L7.events, L7.controls, L8.events, L8.controls], [2, 3, 3, 3]);
  // The broken game of run 2 is an event of L6 and a control of the others.
  assert.deepEqual([L6.events, scores[1].class, scores[1].L6.left_out, scores[1].L7.left_out, scores[1].L8.left_out], [1, "failed", null, null, null]);
  assert.deepEqual(scores[2].L8, { left_out: "no_wrong_call", request: null, tokens: null, signals: null, impossible: null });
});

test("L8 scores the whole first reply and L7 the whole reply to the first request that goes on from it with more messages, without the end token", () => {
  // The second request begins a conversation of its own, and the third asks the first again: neither has read the error.
  writeRun("whole", 1, [
    { calls: [wrong], values: [0, 1, 2, 3] }, { calls: [reading], values: [9] }, { calls: [reading], values: [9], from: 1, again: true },
    { calls: [reading], values: [0, 0, 0], from: 1 }, { calls: [reading], values: [9], from: 1 },
  ]);
  const [{ L7, L8 }] = scoresOf(["whole", [{ run: 1, file: false }]]);
  assert.deepEqual([L8.request, L8.tokens, L7.request, L7.tokens], [1, 5, 4, 4]);
  // With the thought, of 50: 0 1 2 3 50, and 0 0 0 50.
  close(L8.signals.surprisal, 3 + 0.6 * 47);
  close(L7.signals.surprisal, 0.7 * 50);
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
  assert.match(result.stdout, /^L7 not enough events \(0 runs without the file, 0 with it\)/m);
  assert.match(result.stdout, /^L8 left out: no_outcome 0, no_wrong_call 4, no_reply 0, impossible_values 0$/m);
  const look = readJson(join(folder, "out", "whole-runs.json"));
  assert.deepEqual(Object.keys(look), ["looks", "batches", "thresholds", "parameters"]);
  assert.deepEqual(look.looks.map((one) => one.look), ["L6", "L7", "L8"]);
  assert.deepEqual(look.thresholds, VERDICT);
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
