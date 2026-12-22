import assert from "node:assert/strict";
import { test } from "node:test";
import { asksIn, cadenceOf, FACTOR, factorOf, gateOf, minutesOf, newestThatFit, progressOf, promptRoom, reviewDue } from "./rules.mjs";
import { applyOp, emptyTree } from "./tree.mjs";

const OPTIONS = { everyStepUntilPlanned: true, reviewAfterCalls: 10, reviewAfterMinutes: 10, longestCalls: 30, longestMinutes: 30, callsBeforeSplit: 100, correctionsBeforeSplit: 3, ruleRefusals: 1, stuckAnswers: 3 };
const NOTHING_ASKED = { afterCalls: null, afterMinutes: null };
const node = (...ops) => [{ op: "open", name: "lead" }, ...ops].reduce((tree, op, index) => applyOp(tree, { agent: "a", at: index + 1, ...op }), emptyTree()).agents.a;
const PLANNED = [{ op: "goal", goal: "g" }, { op: "tasks", tasks: [{ title: "One" }, { title: "Two" }] }];
const work = (extra = {}) => ({ calls: 1, since: 0, taskCalls: 1, corrections: 0, spoke: false, failures: 0, ...extra });
const why = (plan, done = {}, { now = 0, options = {} } = {}) => reviewDue({ node: plan, work: work(done), now, options: { ...OPTIONS, ...options } })?.why ?? null;

test("a planner looks again when it asked to, or when the options say if it asked nothing", () => {
  assert.deepEqual(cadenceOf(NOTHING_ASKED, OPTIONS), { calls: 10, minutes: 10 });
  assert.deepEqual(cadenceOf({ afterCalls: 5, afterMinutes: null }, OPTIONS), { calls: 5, minutes: 30 });
  assert.deepEqual(cadenceOf({ afterCalls: 500, afterMinutes: 90 }, OPTIONS), { calls: 30, minutes: 30 }, "never later than the longest");
  assert.deepEqual(cadenceOf({ afterCalls: 500, afterMinutes: null }, { ...OPTIONS, longestCalls: null, longestMinutes: null }), { calls: 500, minutes: null });
});

test("an agent is reviewed at every step until it has a goal and tasks, if the option says so", () => {
  assert.equal(why(node()), "planning");
  assert.equal(why(node(...PLANNED)), null);
  assert.equal(why(node(), {}, { options: { everyStepUntilPlanned: false } }), null);
});

test("nothing is due while the agent has done nothing", () => {
  assert.equal(why(node(), { calls: 0, spoke: true }), null);
});

test("with a plan, the calls or the minutes since the last review make one due", () => {
  assert.equal(why(node(...PLANNED), { calls: 9 }), null);
  assert.equal(why(node(...PLANNED), { calls: 10 }), "calls");
  assert.equal(why(node(...PLANNED), {}, { now: 10 * 60_000 - 1 }), null);
  assert.equal(why(node(...PLANNED), {}, { now: 10 * 60_000 }), "minutes");
  assert.equal(why(node(...PLANNED, { op: "review", afterCalls: 20 }), { calls: 19 }), null);
  assert.equal(why(node(...PLANNED, { op: "review", afterCalls: 2 }), { calls: 2 }), "calls");
});

test("a message of the user makes one due at once", () => {
  assert.equal(why(node(...PLANNED), { spoke: true }), "message");
});

test("a task of many calls, or an agent corrected many times, asks whether to split", () => {
  assert.deepEqual(reviewDue({ node: node(...PLANNED), work: work({ taskCalls: 100 }), now: 0, options: OPTIONS }), { why: "large", split: true });
  assert.deepEqual(reviewDue({ node: node(...PLANNED), work: work({ corrections: 3 }), now: 0, options: OPTIONS }), { why: "corrected", split: true });
  assert.equal(why(node(...PLANNED), { taskCalls: 1000, corrections: 9 }, { options: { callsBeforeSplit: null, correctionsBeforeSplit: null } }), null);
});

test("after a failed review the next step tries again, then ever later ones", () => {
  assert.equal(why(node(), { failures: 1, calls: 1 }), "planning");
  assert.equal(why(node(), { failures: 3, calls: 3 }), null);
  assert.equal(why(node(), { failures: 3, calls: 4 }), "planning");
  assert.equal(why(node(), { failures: 30, calls: 10 }), "planning");
});

const gate = (input) => gateOf({ acted: true, open: 0, refusals: 0, held: 0, cut: false, asks: false, ...input }, OPTIONS);

test("an agent that only talked answers freely", () => {
  assert.equal(gate({ acted: false }), "pass");
  assert.equal(gate({ acted: false, cut: true }), "pass");
});

test("a question asked before any work is judged by the planner, until it was sent back too often", () => {
  assert.equal(gate({ acted: false, asks: true }), "review");
  assert.equal(gate({ acted: false, asks: true, held: 3 }), "pass");
  for (const text of ["Which colour?", "Do you want **blue or red?** Tell me.", "¿Qué color?\nDime."]) assert.equal(asksIn(text), true, text);
  for (const text of ["Hello!", "It opens page.html?at=3 at once."]) assert.equal(asksIn(text), false, text);
});

test("an answer with open tasks is refused by rule first, then judged by the planner", () => {
  assert.equal(gate({ open: 2 }), "refuse");
  assert.equal(gate({ open: 2, refusals: 1 }), "review");
  assert.equal(gateOf({ acted: true, open: 2, refusals: 0, held: 0, cut: false, asks: false }, { ...OPTIONS, ruleRefusals: 0 }), "review");
});

test("work with nothing open, and an answer without work while tasks are open, are judged by the planner", () => {
  assert.equal(gate({}), "review");
  assert.equal(gate({ acted: false, open: 2 }), "review");
});

test("an answer the output limit cut is sent back by rule", () => {
  assert.equal(gate({ cut: true, refusals: 5 }), "refuse");
});

test("an answer given again and again with nothing done between goes through", () => {
  assert.equal(gate({ open: 2, held: 2, refusals: 1 }), "review");
  assert.equal(gate({ open: 2, held: 3, refusals: 1 }), "stuck");
  assert.equal(gate({ cut: true, held: 3 }), "stuck");
});

test("a chat too long for the room loses its oldest messages, never part of one", () => {
  const entries = [40, 30, 20, 10].map((tokens) => ({ tokens }));
  assert.deepEqual(newestThatFit(entries, 100), { kept: entries, dropped: 0 });
  assert.deepEqual(newestThatFit(entries, 59), { kept: entries.slice(2), dropped: 2 });
  assert.deepEqual(newestThatFit(entries, 5), { kept: [], dropped: 4 });
  assert.deepEqual(newestThatFit([], 5), { kept: [], dropped: 0 });
});

test("a planner's prompt leaves room for its reply, in the option's window or the model's", () => {
  assert.deepEqual(promptRoom({ windowTokens: 100_000, replyTokens: 16_000, modelWindow: null }), { window: 100_000, prompt: 84_000 });
  assert.deepEqual(promptRoom({ windowTokens: 100_000, replyTokens: 16_000, modelWindow: 32_000 }), { window: 32_000, prompt: 24_000 });
});

test("the measure follows what the provider counted, within bounds", () => {
  assert.equal(factorOf({ estimated: 100, counted: null }, FACTOR.start), FACTOR.start);
  assert.equal(factorOf({ estimated: 100, counted: 200 }, 1), 2.1);
  assert.equal(factorOf({ estimated: 100, counted: 10 }, 2), FACTOR.least);
  assert.equal(factorOf({ estimated: 100, counted: 9999 }, 2), FACTOR.most);
});

test("minutes are whole, and progress says where the current task stands", () => {
  assert.equal(minutesOf(15 * 60_000 + 59_000), 15);
  assert.deepEqual(progressOf(node(...PLANNED, { op: "mark", task: 1, status: "done" })), { total: 2, open: 1, place: 2 });
});
