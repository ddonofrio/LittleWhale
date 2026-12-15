// Agent training's measure: nearness from the judge's classes, tool failures from a trace, the pooled noise, the
// band, the comparison of two versions with its anchor, and the closing decision.
import assert from "node:assert/strict";
import { test } from "node:test";
import * as measure from "../training-measure.mjs";
import {
  anchorAfter,
  band,
  better,
  caseLearnt,
  closingDecision,
  decidingSide,
  failuresOf,
  judgeFlips,
  markOf,
  matterWeight,
  nearnessOf,
  pooledNoise,
  repairsOf,
  studentQuantile,
} from "../training-measure.mjs";

const near = (actual, expected, within = 1e-3) => assert.ok(Math.abs(actual - expected) <= within, `${actual} is not near ${expected}`);

const both = { text: "a", in1: true, in2: true };
const one = { text: "b", in1: true, in2: false };
const judged = (classes, beyond = []) => ({ matters: classes.map(([has, repeated = 0]) => ({ has, repeated })), beyond, remark: "" });

test("nearness is coverage over one plus excess", () => {
  const matters = [both, both, both, both];
  const result = nearnessOf(judged([["whole"], ["part"], ["none"], ["whole"]], [{ what: "x", kind: "not-needed" }]), matters);
  near(result.coverage, 2.5 / 4);
  near(result.excess, 1 / 4);
  near(result.nearness, 2.5 / 4 / (1 + 1 / 4));
  assert.equal(nearnessOf(judged([["whole"], ["whole"], ["whole"], ["whole"]]), matters).nearness, 1);
});

test("excess is extra over the total weight of the matters", () => {
  const matters = [both, one, one];
  const result = nearnessOf(judged([["whole"], ["whole"], ["whole"]], [{ what: "x", kind: "wrong" }]), matters);
  assert.equal(result.extra, 1);
  near(result.excess, 1 / 2);
  near(result.nearness, 1 / 1.5);
});

test("a matter in one reference weighs half", () => {
  assert.equal(matterWeight(both), 1);
  assert.equal(matterWeight(one), 0.5);
  assert.equal(matterWeight({ text: "c", in1: false, in2: true }), 0.5);
  const result = nearnessOf(judged([["whole"], ["none"]]), [both, one]);
  near(result.coverage, 1 / 1.5);
});

test("another way counts nothing, not-needed and wrong count one", () => {
  const beyond = [
    { what: "a", kind: "another-way" },
    { what: "b", kind: "another-way" },
    { what: "c", kind: "not-needed" },
    { what: "d", kind: "wrong" },
  ];
  assert.equal(nearnessOf(judged([["whole"], ["whole"]], beyond), [both, both]).extra, 2);
  assert.equal(nearnessOf(judged([["whole"], ["whole"]], beyond.slice(0, 2)), [both, both]).nearness, 1);
});

test("repeated counts each extra time", () => {
  const result = nearnessOf(judged([["whole", 2], ["part", 1]]), [both, both]);
  assert.equal(result.extra, 3);
  near(result.nearness, 0.75 / (1 + 3 / 2));
});

test("a judgement whose matters do not match the list is refused with a sentence", () => {
  assert.throws(() => nearnessOf(judged([["whole"]]), [both, both]), /judgement has 1 matter.*list has 2/);
  assert.throws(() => nearnessOf(judged([]), []), /no matter/);
});

// A trace as `<node>.trace.jsonl` holds it.
let seq = 0;
const event = (sessionId, type, data) => ({ sessionId, type, seq: seq++, time: seq, data });
const call = (sessionId, id, name, args) => event(sessionId, "tool/call", { turn: 1, step: 1, callId: id, name, arguments: typeof args === "string" ? args : JSON.stringify(args) });
const result = (sessionId, id, text, { isError = false, error } = {}) =>
  event(sessionId, "tool/result", { turn: 1, step: 1, message: { role: "tool", toolCallId: id, isError, content: [{ type: "text", text }] }, ...(error ? { error } : {}) });
const turnEnd = (sessionId, reason) => event(sessionId, "turn/end", { turn: 1, reason });
const kinds = (failures) => failures.map((failure) => failure.kind);

test("a failure is an error result, and a breaker's, an overflow's or a bad request's end, and a repeated success is none", () => {
  const events = [
    event("lead", "turn/start", { turn: 1 }),
    call("lead", "c1", "read", { path: "a.md" }),
    result("lead", "c1", "Error: no such file", { isError: true, error: { name: "ToolError", code: "NOT_FOUND" } }),
    call("lead", "c2", "read", { path: "b.md", offset: 1 }),
    result("lead", "c2", "text"),
    call("lead", "c3", "read", { offset: 1, path: "b.md" }),
    result("lead", "c3", "text"),
    turnEnd("lead", { kind: "error", error: { code: "MALFORMED_TOOL_CALLS", message: "Three calls of write in a row had invalid arguments." } }),
    turnEnd("kid", { kind: "error", error: { code: "CONTEXT_WINDOW_EXCEEDED", message: "too long" } }),
    turnEnd("kid2", { kind: "error", error: { code: "INVALID_REQUEST", status: 400, message: "HTTP 400 bad field" } }),
  ];
  const failures = failuresOf(events);
  assert.deepEqual(kinds(failures), ["error", "breaker", "overflow", "bad-request"]);
  assert.deepEqual(failures[0], { sessionId: "lead", tool: "read", arguments: '{"path":"a.md"}', error: "Error: no such file", kind: "error" });
  assert.equal(failures[1].error, "Three calls of write in a row had invalid arguments.");
  assert.equal(failures[1].tool, null);
});

test("a call that succeeds after an error, and a turn ended otherwise, are not failures", () => {
  const events = [
    call("lead", "c1", "grep", { pattern: "x" }),
    result("lead", "c1", "found"),
    call("kid", "c2", "grep", { pattern: "x" }),
    result("kid", "c2", "found"),
    call("kid", "c3", "read", { path: "gone" }),
    result("kid", "c3", "Error: gone", { isError: true }),
    call("kid", "c4", "read", { path: "gone" }),
    result("kid", "c4", "Error: gone", { isError: true }),
    call("kid", "c5", "read", { path: "gone" }),
    result("kid", "c5", "now here"),
    turnEnd("lead", { kind: "completed" }),
    turnEnd("kid", { kind: "error", error: { code: "AUTH", status: 401, message: "key refused" } }),
  ];
  assert.deepEqual(kinds(failuresOf(events)), ["error", "error"]);
});

test("a call that succeeds two, three, or ten times is never a failure, whatever the tool", () => {
  const times = (sessionId, name, args, count, prefix) => Array.from({ length: count }, (_, index) => [call(sessionId, `${prefix}${index}`, name, args), result(sessionId, `${prefix}${index}`, "ok")]).flat();
  const events = [
    ...times("lead", "memory_write", { key: "plan", value: "v1" }, 2, "w"),
    ...times("lead", "memory_read", { key: "plan" }, 3, "r"),
    call("lead", "w9", "memory_write", { key: "plan", value: "v2" }),
    result("lead", "w9", "ok"),
    ...times("lead", "memory_read", { key: "plan" }, 2, "s"),
    ...times("lead", "bash", { description: "Test", command: "npm test" }, 10, "b"),
    ...times("lead", "wait_agent", { id: "k" }, 10, "k"),
  ];
  assert.deepEqual(failuresOf(events), []);
});

test("a call that failed is a failure each time it fails, however often it is made", () => {
  const events = Array.from({ length: 3 }, (_, index) => [call("lead", `m${index}`, "read", { path: "gone" }), result("lead", `m${index}`, "Error: gone", { isError: true })]).flat();
  assert.deepEqual(kinds(failuresOf(events)), ["error", "error", "error"]);
});

test("the measure counts from the trace alone, with no list of tools meant to repeat", () => {
  assert.equal(failuresOf.length, 1);
  assert.equal("DEFAULT_REPEAT_IGNORE" in measure, false);
});

test("a finished command with a non-zero status is not a failure", () => {
  const events = [
    call("lead", "c1", "bash", { description: "Run", command: "no-such-program" }),
    result("lead", "c1", "no-such-program: command not found\n[exit code: 127]"),
    call("lead", "c2", "bash", { description: "Test", command: "npm test" }),
    result("lead", "c2", "1 failing\n[exit code: 1]", { isError: true }),
    call("lead", "c3", "bash", { description: "Wait", command: "sleep 99" }),
    result("lead", "c3", "Error: spawn failed", { isError: true }),
    call("lead", "c4", "read", { path: "x" }),
    result("lead", "c4", "Error: x\n[exit code: 1]", { isError: true }),
  ];
  assert.deepEqual(
    failuresOf(events).map((failure) => failure.tool),
    ["bash", "read"],
  );
});

test("a repaired call is not a failure", () => {
  // The gateway hands the harness the call as repaired, so the trace holds it well-formed and the run sees it
  // succeed; the repair itself is a notice, counted apart, one for each call it repaired or promoted from text.
  const notices = [
    'The arguments of a call of write were repaired before it ran. The model wrote: {path: "a.md"}',
    'The model called a tool named "Read", which is not offered; the call was sent to "read".',
    "The model wrote a tool call as text, which was turned into a call of read. The text was: <read>",
    "The model wrote 3 tool calls as text, which were turned into calls of read, grep. The text was: <read>",
    "The model wrote its thinking inside the answer's text; the gateway moved it to the reasoning.",
    "The model's server sent a tool call without an id; the call was given one.",
    "Something else.",
  ];
  assert.equal(repairsOf(notices), 6);
});

test("the pooled noise of known groups", () => {
  const noise = pooledNoise([[1, 3], [2, 4, 6], [5]]);
  assert.equal(noise.df, 3);
  near(noise.sigma, Math.sqrt(10 / 3), 1e-12);
  assert.deepEqual(pooledNoise([[1], [2]]), { sigma: 0, df: 0 });
});

test("the band takes Student's quantile with the pool's degrees of freedom, at 50% and at 90%", () => {
  near(studentQuantile(0.75, 4), 0.7407);
  near(studentQuantile(0.95, 4), 2.1318);
  near(studentQuantile(0.75, 100000), 0.6745);
  near(studentQuantile(0.95, 100000), 1.6449);
  near(studentQuantile(0.975, 1), 12.7062, 1e-2);
  const two = markOf([{ nearness: [0.5, 0.6], failures: [1, 2] }, { nearness: [0.7, 0.8], failures: [0, 1] }]);
  // band = t · σ · √(2 / (r·P)), r = 2, P = 2.
  near(band({ sigma: 0.1, df: 4 }, 0.5, two, two), 0.7407 * 0.1 * Math.sqrt(2 / 4));
  near(band({ sigma: 0.1, df: 4 }, 0.9, two, two), 2.1318 * 0.1 * Math.sqrt(2 / 4));
});

test("the band of marks with unequal run counts", () => {
  const three = markOf([{ nearness: [1, 1, 1], failures: [0, 0, 0] }, { nearness: [1, 1, 1], failures: [0, 0, 0] }]);
  const six = markOf([{ nearness: [1, 1, 1, 1, 1, 1], failures: [0, 0, 0, 0, 0, 0] }, { nearness: [1, 1, 1, 1, 1, 1], failures: [0, 0, 0, 0, 0, 0] }]);
  near(band({ sigma: 0.2, df: 4 }, 0.5, six, three), 0.7407 * 0.2 * Math.sqrt(1 / (6 * 2) + 1 / (3 * 2)));
});

// A mark as the comparison reads it: nearness, failures, and two problems of three runs each.
const mark = (nearness, failures) => ({ nearness, failures, problems: 2, varianceUnit: 1 / 6 });
// With σ_N = 0.1 and σ_F = 1 at 4 degrees of freedom and 50%, band_N ≈ 0.0428 and band_F ≈ 0.428.
const settings = { noiseN: { sigma: 0.1, df: 4 }, noiseF: { sigma: 1, df: 4 }, certainty: 0.5 };

test("a tie in nearness goes to fewer failures beyond their band, within the band of the anchor", () => {
  const anchor = mark(0.6, 3);
  assert.deepEqual(better(mark(0.59, 2), anchor, anchor, settings), { better: true, on: "failures" });
  assert.deepEqual(better(mark(0.59, 2.8), anchor, anchor, settings), { better: false, on: null });
  assert.deepEqual(better(mark(0.65, 3), anchor, anchor, settings), { better: true, on: "nearness" });
  assert.deepEqual(better(mark(0.55, 0), anchor, anchor, settings), { better: false, on: null });
  // A loss of nearness beyond the band of the best is not better, even within the band of the anchor.
  assert.deepEqual(better(mark(0.57, 0), mark(0.62, 2), anchor, settings), { better: false, on: null });
});

test("versions that each win on failures stay within one band of the anchor", () => {
  const anchor = mark(0.6, 3);
  const first = mark(0.58, 2);
  assert.equal(better(first, anchor, anchor, settings).on, "failures");
  assert.equal(anchorAfter(better(first, anchor, anchor, settings), first, anchor), anchor);
  // Within the band of the best, but its loss added to the first's passes the band of the anchor.
  const second = mark(0.555, 1);
  assert.deepEqual(better(second, first, anchor, settings), { better: false, on: null });
  // Within the anchor's band, it wins.
  assert.deepEqual(better(mark(0.575, 1), first, anchor, settings), { better: true, on: "failures" });
});

test("the anchor moves only on a win on nearness", () => {
  const anchor = mark(0.6, 3);
  const nearer = mark(0.7, 3);
  assert.equal(anchorAfter(better(nearer, anchor, anchor, settings), nearer, anchor), nearer);
  const fewer = mark(0.6, 1);
  assert.equal(anchorAfter(better(fewer, anchor, anchor, settings), fewer, anchor), anchor);
  const worse = mark(0.4, 3);
  assert.equal(anchorAfter(better(worse, anchor, anchor, settings), worse, anchor), anchor);
});

test("within both bands, not better", () => {
  const best = mark(0.6, 3);
  assert.deepEqual(better(mark(0.62, 2.8), best, best, settings), { better: false, on: null });
});

test("with one run per problem the band is 0", () => {
  const noise = pooledNoise([[0.4], [0.6], [0.5]]);
  assert.deepEqual(noise, { sigma: 0, df: 0 });
  const single = markOf([{ nearness: [0.4], failures: [1] }, { nearness: [0.6], failures: [0] }]);
  assert.equal(band(noise, 0.9, single, single), 0);
  const settingsOfOne = { noiseN: noise, noiseF: noise, certainty: 0.9 };
  assert.deepEqual(better(mark(0.51, 3), mark(0.5, 3), mark(0.5, 3), settingsOfOne), { better: true, on: "nearness" });
});

test("the side kept aside decides when it has a problem", () => {
  assert.deepEqual(decidingSide([{ side: "train" }, { side: "aside" }, { side: "out" }]), { side: "aside", keptAside: true });
  assert.deepEqual(decidingSide([{ side: "train" }, { side: "out" }]), { side: "train", keptAside: false });
});

test("a side's mark is the mean over its problems of the mean over their runs", () => {
  const side = markOf([{ nearness: [0.2, 0.4], failures: [2, 4] }, { nearness: [0.9], failures: [0] }]);
  near(side.nearness, (0.3 + 0.9) / 2, 1e-12);
  near(side.failures, (3 + 0) / 2, 1e-12);
  assert.equal(side.problems, 2);
  near(side.varianceUnit, (1 / 2 + 1) / 4, 1e-12);
});

test("the judge's flips are the share of matters whose class differs between two judgements of a run", () => {
  const pairs = [
    [judged([["whole"], ["part"], ["none", 0]]), judged([["whole"], ["whole"], ["none", 2]])],
    [judged([["part", 1]]), judged([["part", 3]])],
  ];
  near(judgeFlips(pairs), 2 / 4, 1e-12);
});

test("the closing measure applies a gain that holds on fresh runs, and nothing when the best is version 0", () => {
  assert.deepEqual(closingDecision({ bestVersion: 0 }), { applied: false, gain: 0, on: null });
  const shown = closingDecision({ bestVersion: 2, best: mark(0.7, 3), zero: mark(0.6, 3), ...settings });
  assert.equal(shown.applied, true);
  assert.equal(shown.on, "nearness");
  near(shown.gain, 0.1, 1e-12);
  const lost = closingDecision({ bestVersion: 2, best: mark(0.61, 3), zero: mark(0.6, 3), ...settings });
  assert.deepEqual([lost.applied, lost.on], [false, null]);
});

test("a case learnt is a gap between the two sides grown beyond the band", () => {
  const start = { train: mark(0.5, 3), aside: mark(0.5, 3) };
  assert.equal(caseLearnt({ train: mark(0.8, 3), aside: mark(0.52, 3) }, start, 0.1), true);
  assert.equal(caseLearnt({ train: mark(0.6, 3), aside: mark(0.55, 3) }, start, 0.1), false);
});
