import assert from "node:assert/strict";
import { test } from "node:test";
import {
  afterCall, askText, beforeCall, callKey, canonicalArguments, detailedReminder, duplicateNotice, GENTLE_REMINDER, newState, previewArguments, startStep,
  takenNotice, thresholdsOf, toolRan, wildcard,
} from "./rules.mjs";

const options = (over = {}) => ({ detection: "consecutive", action: "remind", thresholds: [3, 5, 8], forceFinalAfter: null, takeAwayAt: null, takeAwayFor: "until-another-tool", ignore: [], ...over });
const unsloth = (over = {}) => options({ detection: "earlier-success", action: "skip", thresholds: [2], forceFinalAfter: 2, ...over });
const littlewhale = (over = {}) => options({ detection: "off", action: "remind", thresholds: [3], forceFinalAfter: null, takeAwayAt: 3, ...over });

/** Run one call through the state: decide, and when it runs, record it as succeeded unless `failed`; the tools it gave back are kept as `returned`. */
function run(state, tool, args, opts, { failed = false, callId = `c${Math.random()}`, shown } = {}) {
  const decision = beforeCall(state, { tool, args, options: opts, shown });
  if (decision.kind === "run" && decision.key) afterCall(state, { tool, key: decision.key, callId, failed });
  if (decision.kind === "run") decision.returned = toolRan(state, { tool, key: decision.key, failed, options: opts });
  return decision;
}

/** A state at the first step of turn 1, and a function that starts its next step. */
function turn() {
  const state = newState();
  let step = 1;
  startStep(state, { turn: 1, step, userMessage: true });
  return { state, next: () => startStep(state, { turn: 1, step: (step += 1), userMessage: false }) };
}

/** The kinds of a run of calls, each in a step of its own. */
function kinds({ state, next }, calls, opts) {
  return calls.map(([tool, args, failed]) => {
    const decision = run(state, tool, args, opts, { failed });
    next();
    return decision.kind;
  });
}

const MISSING = ["read", { file_path: "index.html" }, true];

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

test("the notice of a taken tool names it, says why, until when, and what to do now", () => {
  assert.equal(
    takenNotice("read", 3, "until-another-tool"),
    "Tool 'read' is taken away: the same call of it failed 2 times in a row and was made again. This call was not run, and 'read' is not available until you use another tool. Use another tool, or answer with what you have.",
  );
  assert.equal(
    takenNotice("read", 3, "rest-of-turn"),
    "Tool 'read' is taken away: the same call of it failed 2 times in a row and was made again. This call was not run, and 'read' is not available for the rest of this turn. Use another tool, or answer with what you have.",
  );
  assert.match(takenNotice("bash", 2, "until-another-tool"), /failed once and was made again/);
});

test("with the limit at 3, an identical failing call runs twice and the third is denied and takes the tool", () => {
  const t = turn();
  assert.deepEqual(kinds(t, [MISSING, MISSING], littlewhale()), ["run", "run"]);
  const denied = run(t.state, ...MISSING.slice(0, 2), littlewhale());
  assert.deepEqual(denied, { kind: "taken", key: callKey("read", { file_path: "index.html" }), notice: takenNotice("read", 3, "until-another-tool"), count: 3, first: true });
  assert.equal(t.state.noops.size, 0, "a denial is not a skipped repeat");
  const other = run(t.state, "read", { file_path: "a.txt" }, littlewhale());
  assert.equal(other.kind, "taken", "any call of the taken tool is denied");
  assert.equal(other.first, false);
  assert.equal(other.notice, takenNotice("read", 3, "until-another-tool"));
});

test("a call of another tool that runs gives the tool back, and the count starts over", () => {
  const t = turn();
  kinds(t, [MISSING, MISSING, MISSING], littlewhale());
  const glob = run(t.state, "glob", { pattern: "*" }, littlewhale());
  assert.deepEqual(glob.returned, ["read"]);
  t.next();
  assert.deepEqual(kinds(t, [MISSING, MISSING, MISSING], littlewhale()), ["run", "run", "taken"]);
});

test("under rest-of-turn, another tool does not give the tool back; the next turn does", () => {
  const t = turn();
  const opts = littlewhale({ takeAwayFor: "rest-of-turn" });
  kinds(t, [MISSING, MISSING, MISSING, ["glob", { pattern: "*" }, false]], opts);
  assert.equal(run(t.state, "read", { file_path: "a.txt" }, opts).kind, "taken");
  assert.deepEqual(startStep(t.state, { turn: 2, step: 1, userMessage: false }), ["read"]);
  assert.equal(run(t.state, ...MISSING.slice(0, 2), opts, { failed: true }).kind, "run");
});

test("another call in between, a success, or a user message starts the count over", () => {
  const between = turn();
  assert.deepEqual(kinds(between, [MISSING, MISSING, ["grep", { pattern: "x" }, false], MISSING, MISSING], littlewhale()), ["run", "run", "run", "run", "run"]);
  const success = turn();
  assert.deepEqual(kinds(success, [["bash", { command: "make" }, true], ["bash", { command: "make" }, false], ["bash", { command: "make" }, true], ["bash", { command: "make" }, true]], littlewhale({ detection: "consecutive", action: "remind" })), ["run", "run", "run", "run"]);
  const message = turn();
  kinds(message, [MISSING, MISSING, MISSING], littlewhale());
  assert.deepEqual(startStep(message.state, { turn: 1, step: 9, userMessage: true }), ["read"]);
  assert.deepEqual(kinds(message, [MISSING, MISSING], littlewhale()), ["run", "run"]);
});

test("a tool allowed to repeat is never taken, and does not break the count of another call", () => {
  const t = turn();
  const opts = littlewhale({ ignore: [wildcard("todo_write")] });
  assert.deepEqual(kinds(t, Array.from({ length: 5 }, () => ["todo_write", {}, true]), opts), ["run", "run", "run", "run", "run"]);
  assert.deepEqual(kinds(t, [MISSING, ["todo_write", {}, false], MISSING, MISSING], opts), ["run", "run", "run", "taken"]);
  assert.deepEqual(run(t.state, "todo_write", {}, opts).returned, ["read"], "running it is running another tool");
});

test("under littlewhale, a call identical to one that succeeded runs every time with no reminder, while a failing one is taken at the third", () => {
  const t = turn();
  const decisions = Array.from({ length: 10 }, () => {
    const decision = run(t.state, "memory_write", { key: "plan", value: "v1" }, littlewhale());
    t.next();
    return decision;
  });
  assert.deepEqual(decisions.map((decision) => [decision.kind, decision.reminder]), Array.from({ length: 10 }, () => ["run", undefined]));
  assert.equal(t.state.noops.size, 0);
  assert.deepEqual(kinds(t, [MISSING, MISSING, MISSING], littlewhale()), ["run", "run", "taken"]);
});

test("with no limit no tool is taken, and the limit holds with repeat detection off", () => {
  const unlimited = turn();
  assert.deepEqual(kinds(unlimited, Array.from({ length: 6 }, () => MISSING), littlewhale({ takeAwayAt: null })), ["run", "run", "run", "run", "run", "run"]);
  const off = turn();
  assert.deepEqual(kinds(off, [MISSING, MISSING, MISSING], littlewhale({ detection: "off" })), ["run", "run", "taken"]);
  const two = turn();
  assert.deepEqual(kinds(two, [MISSING, MISSING], littlewhale({ takeAwayAt: 2 })), ["run", "taken"]);
});

test("under earlier-success, a failed call made again runs again", () => {
  const t = turn();
  assert.deepEqual(kinds(t, [["read", { file_path: "x" }, true], ["read", { file_path: "x" }, true]], unsloth()), ["run", "run"]);
});

test("a call refused before it ran neither adds to the failing count nor starts it over", () => {
  const t = turn();
  const refused = () => {
    // Refused by another rule before it ran: decided, never executed.
    assert.equal(beforeCall(t.state, { tool: "read", args: { path: "a.txt" }, options: littlewhale() }).kind, "run");
    t.next();
  };
  for (let index = 0; index < 5; index += 1) refused();
  assert.equal(t.state.failing, null, "refused calls are not failures");
  run(t.state, ...MISSING.slice(0, 2), littlewhale(), { failed: true });
  t.next();
  refused();
  run(t.state, ...MISSING.slice(0, 2), littlewhale(), { failed: true });
  t.next();
  refused();
  assert.equal(run(t.state, ...MISSING.slice(0, 2), littlewhale()).kind, "taken", "the refused calls in between did not break the count");
});
