import assert from "node:assert/strict";
import { test } from "node:test";
import {
  afterCall, askText, beforeCall, callKey, canonicalArguments, detailedReminder, duplicateNotice, GENTLE_REMINDER, newState, previewArguments, startStep,
  thresholdsOf, wildcard,
} from "./rules.mjs";

const options = (over = {}) => ({ detection: "consecutive", action: "remind", thresholds: [3, 5, 8], forceFinalAfter: null, ignore: [], ...over });
const unsloth = (over = {}) => options({ detection: "earlier-success", action: "skip", thresholds: [2], forceFinalAfter: 2, ...over });

/** Run one call through the state: decide, and when it runs, record it as succeeded unless `failed`. */
function run(state, tool, args, opts, { failed = false, callId = `c${Math.random()}`, shown } = {}) {
  const decision = beforeCall(state, { tool, args, options: opts, shown });
  if (decision.kind === "run" && decision.key) afterCall(state, { tool, key: decision.key, callId, failed });
  return decision;
}

test("arguments that differ only in key order are the same call", () => {
  assert.equal(canonicalArguments({ b: 1, a: { d: 2, c: [{ y: 1, x: 2 }] } }), '{"a":{"c":[{"x":2,"y":1}],"d":2},"b":1}');
  assert.equal(callKey("read", { a: 1, b: 2 }), callKey("read", { b: 2, a: 1 }));
});

test("the reminders and the notices are the source projects' texts", () => {
  assert.match(GENTLE_REMINDER, /^You are repeating the exact same tool call with identical arguments\./);
  assert.equal(detailedReminder("read", 5, '{"a":1}').split("\n").slice(0, 4).join("\n"), 'Repeated tool call detected:\n- tool: read\n- consecutive_calls: 5\n- arguments: {"a":1}');
  assert.equal(
    duplicateNotice("read"),
    "One earlier request to call tool 'read' in this batch was not executed because an identical call had already completed successfully and nothing has changed since, so its result above still holds. Do not repeat the same tool call. Answer from the results you have; call a different tool only if it would return information you do not have yet.",
  );
  assert.match(duplicateNotice("read", { final: true, resultShown: false }), /but its result was dropped to save space; do not guess it\. Provide the final answer now without calling more tools\.$/);
  assert.match(askText("read", 3, "{}"), /^Continue after repeated failures: read was called 3 times in a row/);
  assert.equal(previewArguments("abcdef", 3), "abc… (+3 more chars)");
});

test("wildcards match whole tool names, and thresholds are sorted whole numbers of 2 or more", () => {
  assert.equal(wildcard("browser_*").test("browser_click"), true);
  assert.equal(wildcard("browser_*").test("my_browser_click"), false);
  assert.equal(wildcard("a.b").test("axb"), false);
  assert.deepEqual(thresholdsOf([{ count: 8 }, { count: 3 }, { count: 5 }, { count: 3 }, { count: 1 }]), [3, 5, 8]);
});

test("consecutive remind: the 3rd call gets the gentle reminder, the 5th and 8th the detailed one, the 4th none", () => {
  const state = newState();
  startStep(state, { turn: 1, step: 1, userMessage: true });
  const reminders = [];
  for (let index = 1; index <= 8; index += 1) reminders.push(run(state, "read", { file_path: "a" }, options()).reminder);
  assert.deepEqual(reminders.map((text) => (text === GENTLE_REMINDER ? "gentle" : text ? "detailed" : null)), [null, null, "gentle", null, "detailed", null, null, "detailed"]);
  assert.match(reminders[4], /consecutive_calls: 5/);
});

test("a user message, or a different call, starts the chain over; an ignored tool does neither", () => {
  const state = newState();
  const opts = options({ ignore: [wildcard("todo_*")] });
  startStep(state, { turn: 1, step: 1, userMessage: true });
  run(state, "read", {}, opts);
  run(state, "read", {}, opts);
  run(state, "todo_write", {}, opts);
  assert.equal(run(state, "read", {}, opts).reminder, GENTLE_REMINDER);
  startStep(state, { turn: 2, step: 1, userMessage: true });
  assert.equal(run(state, "read", {}, opts).reminder, undefined);
  run(state, "grep", {}, opts);
  run(state, "read", {}, opts);
  assert.equal(run(state, "read", {}, opts).reminder, undefined);
});

test("consecutive ask asks at the first threshold and at every repeat after it", () => {
  const state = newState();
  startStep(state, { turn: 1, step: 1, userMessage: true });
  const kinds = [1, 2, 3, 4].map(() => run(state, "bash", { command: "ls" }, options({ action: "ask", thresholds: [3] })).kind);
  assert.deepEqual(kinds, ["run", "run", "ask", "ask"]);
});

test("earlier-success skip: a repeat of a successful call is skipped even when not consecutive", () => {
  const state = newState();
  startStep(state, { turn: 1, step: 1, userMessage: true });
  assert.equal(run(state, "read", { file_path: "a" }, unsloth()).kind, "run");
  startStep(state, { turn: 1, step: 2, userMessage: false });
  assert.equal(run(state, "glob", { pattern: "*" }, unsloth()).kind, "run");
  startStep(state, { turn: 1, step: 3, userMessage: false });
  const skipped = run(state, "read", { file_path: "a" }, unsloth());
  assert.equal(skipped.kind, "skip");
  assert.equal(skipped.notice, duplicateNotice("read"));
});

test("a failed call does not make a later identical call a repeat", () => {
  const state = newState();
  startStep(state, { turn: 1, step: 1, userMessage: true });
  run(state, "read", { file_path: "x" }, unsloth(), { failed: true });
  startStep(state, { turn: 1, step: 2, userMessage: false });
  assert.equal(run(state, "read", { file_path: "x" }, unsloth()).kind, "run");
});

test("new work makes earlier workspace results stale; an identical edit is not new work", () => {
  const state = newState();
  const step = (n) => startStep(state, { turn: 1, step: n, userMessage: n === 1 });
  step(1);
  run(state, "bash", { command: "npm test" }, unsloth());
  step(2);
  run(state, "edit", { file_path: "a", old_string: "x", new_string: "y" }, unsloth());
  step(3);
  assert.equal(run(state, "bash", { command: "npm test" }, unsloth()).kind, "run");

  const other = newState();
  const at = (n) => startStep(other, { turn: 1, step: n, userMessage: n === 1 });
  const edit = { file_path: "a", old_string: "x", new_string: "y" };
  at(1);
  run(other, "read", { file_path: "a" }, unsloth());
  at(2);
  run(other, "edit", edit, unsloth());
  at(3);
  assert.equal(run(other, "read", { file_path: "a" }, unsloth()).kind, "run");
  at(4);
  assert.equal(run(other, "edit", edit, unsloth()).kind, "skip");
});

test("two no-op notices for one call ask for the final answer, once", () => {
  const state = newState();
  startStep(state, { turn: 1, step: 1, userMessage: true });
  run(state, "read", { file_path: "a" }, unsloth());
  startStep(state, { turn: 1, step: 2, userMessage: false });
  const first = run(state, "read", { file_path: "a" }, unsloth());
  startStep(state, { turn: 1, step: 3, userMessage: false });
  const second = run(state, "read", { file_path: "a" }, unsloth());
  startStep(state, { turn: 1, step: 4, userMessage: false });
  const third = run(state, "read", { file_path: "a" }, unsloth());
  assert.deepEqual([first.forceFinal, second.forceFinal, third.forceFinal], [false, true, false]);
  assert.match(first.notice, /Answer from the results you have/);
  assert.match(second.notice, /Provide the final answer now/);
  assert.match(third.notice, /Provide the final answer now/);
});

test("with no limit, no-op notices never ask for the final answer", () => {
  const state = newState();
  startStep(state, { turn: 1, step: 1, userMessage: true });
  run(state, "read", {}, unsloth({ forceFinalAfter: null }));
  for (let step = 2; step < 6; step += 1) {
    startStep(state, { turn: 1, step, userMessage: false });
    assert.equal(run(state, "read", {}, unsloth({ forceFinalAfter: null })).forceFinal, false);
  }
});

test("an identical call in the same step is collapsed", () => {
  const state = newState();
  startStep(state, { turn: 1, step: 1, userMessage: true });
  assert.equal(beforeCall(state, { tool: "read", args: { file_path: "a" }, options: unsloth() }).kind, "run");
  const second = beforeCall(state, { tool: "read", args: { file_path: "a" }, options: unsloth() });
  assert.equal(second.kind, "skip");
  assert.equal(second.forceFinal, false);
  assert.equal(state.noops.size, 0);
});

test("a safe tool whose earlier result was dropped runs once more; another says its result was dropped", () => {
  const state = newState();
  startStep(state, { turn: 1, step: 1, userMessage: true });
  run(state, "web_search", { query: "x" }, unsloth(), { callId: "w1" });
  run(state, "read", { file_path: "a" }, unsloth(), { callId: "r1" });
  const dropped = () => false;
  startStep(state, { turn: 1, step: 2, userMessage: false });
  assert.equal(run(state, "web_search", { query: "x" }, unsloth(), { shown: dropped, callId: "w2" }).kind, "run");
  const read = run(state, "read", { file_path: "a" }, unsloth(), { shown: dropped });
  assert.match(read.notice, /dropped to save space/);
  startStep(state, { turn: 1, step: 3, userMessage: false });
  assert.equal(run(state, "web_search", { query: "x" }, unsloth(), { shown: dropped }).kind, "skip");
});

test("a new turn starts the earlier successes over; detection off and empty thresholds never act", () => {
  const state = newState();
  startStep(state, { turn: 1, step: 1, userMessage: true });
  run(state, "read", {}, unsloth());
  startStep(state, { turn: 2, step: 1, userMessage: true });
  assert.equal(run(state, "read", {}, unsloth()).kind, "run");
  assert.deepEqual(beforeCall(newState(), { tool: "read", args: {}, options: options({ detection: "off" }) }), { kind: "run" });
  const empty = newState();
  startStep(empty, { turn: 1, step: 1, userMessage: true });
  for (let index = 0; index < 5; index += 1) assert.equal(run(empty, "read", {}, options({ thresholds: [] })).reminder, undefined);
});
