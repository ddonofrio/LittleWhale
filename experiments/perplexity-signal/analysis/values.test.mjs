// The checks of soundness and the signals, on tokens written by hand and on synthetic runs.

import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { openRun, parametersOf, readLines, writeLines } from "./records.mjs";
import { checkGenerated, checkRead, soundnessOf } from "./soundness.mjs";
import { SIGNALS, annotate, classesOf, lowRuns, signalsOfRun, summary } from "./signals.mjs";
import { writeBatch } from "./testing/synthetic.mjs";

const folder = mkdtempSync(join(tmpdir(), "values-"));
after(() => rmSync(folder, { recursive: true, force: true }));
const fresh = (name, options = {}) => {
  writeBatch(join(folder, name), { runs: 1, ...options });
  return join(folder, name, "run-1");
};
const change = (run, name, map) => {
  for (const request of openRun(run).requests) writeLines(join(request.folder, name), map(readLines(join(request.folder, name))));
  return soundnessOf(openRun(run));
};

const token = (more) => ({
  i: 0, id: 1, position: 5, token: "a", bytes: [97], logprob: Math.log(0.6), rank: 1, entropy: 0.9, margin: Math.log(0.6 / 0.3), phase: "text",
  top: [{ id: 1, logprob: Math.log(0.6) }, { id: 2, logprob: Math.log(0.3) }], ...more,
});

test("each impossible value of a generated token is found", () => {
  assert.deepEqual(checkGenerated(token()), []);
  assert.deepEqual(checkGenerated(token({ id: 2, rank: 2, logprob: Math.log(0.3) })), []);
  assert.deepEqual(checkGenerated(token({ id: 9, rank: 40, logprob: Math.log(0.01) })), []);
  const names = (more) => checkGenerated(token(more));
  assert.deepEqual(names({ rank: 2 }), ["rank_disagrees_with_top"]);
  assert.deepEqual(names({ id: 9, rank: 40, logprob: Math.log(0.35), top: [{ id: 1, logprob: Math.log(0.5) }, { id: 2, logprob: Math.log(0.1) }], margin: Math.log(5) }), ["rank_disagrees_with_top"]);
  assert.deepEqual(names({ entropy: -0.1 }), ["negative_entropy"]);
  assert.deepEqual(names({ margin: 0.1 }), ["margin_disagrees_with_top"]);
  assert.deepEqual(names({ logprob: null }), ["not_a_number"]);
  assert.ok(names({ top: [{ id: 1, logprob: Math.log(0.6) }, { id: 2, logprob: Math.log(0.3) }, { id: 3, logprob: Math.log(0.4) }] }).includes("top_not_descending"));
  assert.ok(names({ top: [{ id: 1, logprob: Math.log(0.6) }, { id: 2, logprob: Math.log(0.6) }], margin: 0 }).includes("probabilities_above_one"));
});

test("each impossible value of a read token is found", () => {
  const read = { position: 1, id: 1, logprob: -1, rank: 2, entropy: 1, margin: 0.5 };
  assert.deepEqual(checkRead(read), []);
  assert.deepEqual(checkRead({ ...read, logprob: 0.5 }), ["positive_logprob"]);
  assert.deepEqual(checkRead({ ...read, rank: 0 }), ["impossible_rank"]);
  assert.deepEqual(checkRead({ ...read, margin: -1 }), ["negative_margin"]);
});

test("a consistent synthetic run is sound", () => {
  const result = soundnessOf(openRun(fresh("sound")));
  assert.equal(result.sound, true, JSON.stringify(result, null, 1));
  assert.equal(result.consistency.ids_differ_share, 0);
  assert.ok(Math.abs(result.consistency.difference.median) < 0.002);
  // The noise of a second reading is even within 0.01 on each side.
  assert.ok(result.consistency.difference.q95 < 0.0101 && result.consistency.difference.q95 > 0.008);
  assert.ok(result.positive_control.boilerplate.entropy_median < 0.02);
  assert.ok(result.positive_control.free_choice.entropy_median > 1);
});

test("read values that are one position off are found", () => {
  const result = change(fresh("shifted"), "prompt.jsonl", (tokens) => tokens.map((read, index) => {
    const { logprob, rank, entropy, margin } = tokens[Math.min(index + 1, tokens.length - 1)];
    return { ...read, logprob, rank, entropy, margin };
  }));
  assert.equal(result.consistency.passed, false);
  const byShift = result.consistency.mean_absolute_difference_by_shift;
  assert.ok(byShift["-1"] < byShift["0"]);
  assert.equal(result.sound, false);
});

test("read values that are one position off are found when nearly every token is certain", () => {
  const run = fresh("certain");
  const certain = (tokens) => tokens.map((record) => (record.logprob > -1.5 ? { ...record, logprob: -1e-6 } : record));
  change(run, "generated.jsonl", certain);
  assert.equal(change(run, "prompt.jsonl", certain).consistency.passed, true);
  const shifted = change(run, "prompt.jsonl", (tokens) => tokens.map((read, index) => ({ ...read, logprob: tokens[Math.min(index + 1, tokens.length - 1)].logprob })));
  assert.equal(shifted.consistency.difference_of_every_token.median, 0);
  assert.equal(shifted.consistency.passed, false);
});

test("positions that are one off are found by the token IDs", () => {
  const result = change(fresh("moved"), "prompt.jsonl", (tokens) => tokens.map((read) => ({ ...read, position: read.position + 1 })));
  assert.equal(result.consistency.passed, false);
  assert.ok(result.consistency.ids_differ_share > 0.5);
});

test("text that is split otherwise when it is read again is matched by its bytes", () => {
  const run = fresh("split");
  const requests = openRun(run).requests;
  const first = requests.find((request) => readLines(join(request.folder, "generated.jsonl")).length > 8);
  const written = readLines(join(first.folder, "generated.jsonl")).find((token) => token.i > 4 && token.bytes.length > 1);
  // Every later prompt that holds the token reads it as two, and all that follows comes one position later: the rest
  // of that prompt, and the reply to it.
  for (const request of requests) {
    const file = join(request.folder, "prompt.jsonl");
    const read = readLines(file);
    const at = read.findIndex((token) => token.position === written.position && token.id === written.id);
    if (at < 0) continue;
    const { bytes, ...rest } = read[at];
    const halves = [bytes.slice(0, 1), bytes.slice(1)].map((part, half) => ({ ...rest, id: 900_000 + half, bytes: part, position: rest.position + half }));
    const later = (token) => ({ ...token, position: token.position + 1 });
    writeLines(file, [...read.slice(0, at), ...halves, ...read.slice(at + 1).map(later)]);
    writeLines(join(request.folder, "generated.jsonl"), readLines(join(request.folder, "generated.jsonl")).map(later));
  }
  const result = soundnessOf(openRun(run));
  const reply = result.consistency.replies.find(({ request }) => request === first.n);
  assert.equal(reply.ids_differ, 1, JSON.stringify(reply));
  assert.equal(reply.first_different, written.i);
  assert.ok(result.consistency.ids_differ_share < 0.05);
  assert.equal(result.consistency.passed, true, JSON.stringify(result.consistency, null, 1));
  // The replies after it begin where their own prompts end, so they are matched as before.
  assert.ok(result.consistency.replies.every(({ request, ids_differ: differ }) => differ === (request === first.n ? 1 : 0)));
});

test("a constant gap between generated and read values is found", () => {
  const result = change(fresh("gap"), "prompt.jsonl", (tokens) => tokens.map((read) => ({ ...read, logprob: read.logprob - 0.2 })));
  assert.ok(Math.abs(result.consistency.difference.median - 0.2) < 0.01);
  assert.equal(result.consistency.passed, false);
});

test("the reply of a request that was repeated is not compared with the reply that took its place", () => {
  const run = fresh("repeated", { variant: "few" });
  const lines = readLines(join(run, "requests.jsonl"));
  const opened = openRun(run);
  // Request 2 becomes a repetition of request 1: the same messages, another reply.
  writeLines(join(run, "requests", "0002", "request.json"), [opened.requests[0].body]);
  writeLines(join(run, "requests.jsonl"), lines);
  const result = soundnessOf(openRun(run));
  assert.ok(!result.consistency.replies.some(({ request }) => request === 1));
});

test("values with no difference between boilerplate and free choices fail the positive control", () => {
  const result = change(fresh("flat"), "generated.jsonl", (tokens) => tokens.map((record) => ({ ...record, entropy: 0.7 })));
  assert.equal(result.positive_control.passed, false);
  assert.equal(result.positive_control.auc, 0.5);
});

const tokensOf = (pieces, phase = "tool_call") => pieces.map((text, i) => ({ i, bytes: [...Buffer.from(text)], phase, logprob: -1, entropy: 1, margin: 1, rank: 1 }));

test("a token has the class its characters and its place give it", () => {
  const classes = (pieces, phase) => classesOf(tokensOf(pieces, phase));
  assert.deepEqual(classes(["<tool_call>", "\n", "<", "function", "=", "write", ">", "\n"]), ["syntax", "whitespace", "syntax", "syntax", "syntax", "word", "syntax", "whitespace"]);
  assert.deepEqual(classes(["  ", "const", " speed", " =", " ", "1", "2", ";"]), ["whitespace", "syntax", "word", "syntax", "whitespace", "number", "number", "syntax"]);
  assert.deepEqual(classes(["src", "/", "game", ".js", " ", "x"]), ["path", "path", "path", "path", "whitespace", "word"]);
  assert.deepEqual(classes(["</", "div", ">"]), ["syntax", "word", "syntax"]);
  assert.deepEqual(classes(["if", " this", " file"], "thinking"), ["word", "word", "word"], "a keyword is a word in prose");
  assert.deepEqual(classes(["é"]), ["word"]);
});

test("doubt and an unlucky draw are told apart by the entropy", () => {
  const base = tokensOf(["a", "b", "c", "d"]);
  const rows = annotate([
    { ...base[0], entropy: 2, rank: 1 }, { ...base[1], entropy: 0.2, rank: 2 }, { ...base[2], entropy: 0.2, rank: 1 }, { ...base[3], entropy: 0.7, rank: 3 },
  ], SIGNALS);
  assert.deepEqual(rows.map((row) => [row.doubt, row.unlucky]), [[true, false], [false, true], [false, false], [false, false]]);
  assert.equal(rows[0].surprisal, 1);
});

test("a summary gives the mean, the upper quantile, the maximum and the count of low-confidence tokens", () => {
  const rows = [0, 1, 2, 3].map((surprisal) => ({ surprisal, entropy: surprisal * 2 }));
  const result = summary(rows, SIGNALS);
  assert.equal(result.tokens, 4);
  assert.equal(result.surprisal_mean, 1.5);
  assert.ok(Math.abs(result.surprisal_quantile - 2.7) < 1e-12);
  assert.equal(result.entropy_max, 6);
  assert.equal(result.low_confidence, 3);
});

test("stretches of abnormally low surprisal are the windows below the run's own quantile, joined", () => {
  const surprisals = [1, 1, 1, 1, 0, 0, 0, 0, 1, 1, 1, 1];
  // Windows of 2: the means are 1 1 1 .5 0 0 0 .5 1 1 1; the quantile .2 of the eleven is 0, so three windows, 4 to 8.
  assert.deepEqual(lowRuns([surprisals], { ...SIGNALS, low_run_window: 2, low_run_quantile: 0.2 }), [[{ start: 4, end: 8, surprisal_mean: 0 }]]);
});

test("the signals of a run are written with their parameters", () => {
  const run = openRun(fresh("signals", { variant: "few" }));
  signalsOfRun(run, join(folder, "out"), SIGNALS);
  for (const name of ["tokens", "windows", "replies", "tool-results", "low-surprisal"]) assert.ok(existsSync(join(folder, "out", "run-1", `${name}.jsonl`)), name);
  const results = readLines(join(folder, "out", "run-1", "tool-results.jsonl"));
  assert.equal(results.length, 6);
  assert.ok(results.every((result) => result.tokens > 0 && result.next_reply_entropy > 0));
  const windows = readLines(join(folder, "out", "run-1", "windows.jsonl")).filter((window) => window.request === 1 && window.phase === "thinking" && window.size === 256);
  assert.deepEqual(windows.map((window) => window.start), [0, 256, 512]);
});

test("a parameter of the command line replaces its default, and an unknown one is refused", () => {
  assert.deepEqual(parametersOf(["in", "--a", "3", "--b", "1,2", "out"], { a: 1, b: [5] }), { places: ["in", "out"], parameters: { a: 3, b: [1, 2] } });
  assert.throws(() => parametersOf(["--c", "1"], { a: 1 }), /Unknown parameter/);
  assert.throws(() => parametersOf(["--a"], { a: 1 }), /needs a value/);
});
