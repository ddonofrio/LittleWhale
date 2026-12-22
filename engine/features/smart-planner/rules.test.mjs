import assert from "node:assert/strict";
import { test } from "node:test";
import { answerJudged, asksIn, FACTOR, factorOf, gateOf, LINE_CHARS, minutesOf, newestThatFit, nextLook, oneLine, plannerStarts, progressOf, promptRoom, reviewDue, startsWork, THOUGHT_CHARS, timesText, withThought } from "./rules.mjs";
import { applyOp, emptyTree } from "./tree.mjs";

const OPTIONS = { startsAfterMinutes: 5, startsAfterCalls: 20, reviewAfterMinutes: 10, longestMinutes: 30, callsBeforeSplit: 100, correctionsBeforeSplit: 3, ruleRefusals: 1, stuckAnswers: 3 };
const MINUTE = 60_000;
const node = (...ops) => [{ op: "open", name: "lead" }, ...ops].reduce((tree, op, index) => applyOp(tree, { agent: "a", at: index + 1, ...op }), emptyTree()).agents.a;
const PLANNED = [{ op: "goal", goal: "g" }, { op: "tasks", tasks: [{ title: "One" }, { title: "Two" }] }];
const work = (extra = {}) => ({ looked: true, calls: 1, since: 0, taskCalls: 1, corrections: 0, spoke: false, failures: 0, ...extra });
const why = (plan, done = {}, { now = 0, options = {} } = {}) => reviewDue({ node: plan, work: work(done), now, options: { ...OPTIONS, ...options } })?.why ?? null;

test("a planner starts once its agent has worked the minutes, or made more calls than the option says, whichever comes first", () => {
  const starts = (worked, calls, options = {}) => plannerStarts({ worked: worked * MINUTE, calls }, { ...OPTIONS, ...options });
  assert.deepEqual([starts(0, 0), starts(4.99, 20), starts(5, 0), starts(0, 21)], [false, false, true, true]);
  assert.equal(starts(0, 0, { startsAfterMinutes: 0 }), true, "0 minutes is from the start");
  assert.deepEqual([starts(600, 20, { startsAfterMinutes: null }), starts(600, 21, { startsAfterMinutes: null })], [false, true], "with the minutes off only the calls count");
  assert.deepEqual([starts(4, 5000, { startsAfterCalls: null }), starts(5, 0, { startsAfterCalls: null })], [false, true], "and the other way round");
  assert.equal(starts(6000, 5000, { startsAfterMinutes: null, startsAfterCalls: null }), false);
});

test("an answer to the person is always judged, and one to the agent that asked for it once the planner has started", () => {
  assert.equal(answerJudged({ planned: false, parent: null }), true);
  assert.equal(answerJudged({ planned: false, parent: "root" }), false);
  assert.equal(answerJudged({ planned: true, parent: "root" }), true);
});

test("a planner that has not looked at the work yet looks before the next step, once the agent has done something", () => {
  assert.equal(why(node(), { looked: false }), "start");
  assert.equal(why(node(), { looked: false, calls: 0 }), null);
  assert.equal(why(node(...PLANNED), { looked: false, taskCalls: 1000, spoke: true }), "start", "the plan there is may be of earlier work");
});

test("a review that changed nothing doubles the time to the next, up to the longest, and one that corrected brings it back", () => {
  const idle = (last) => nextLook({ named: null, idle: true, last }, OPTIONS);
  assert.deepEqual([idle(null), idle(10), idle(20), idle(30)], [20, 20, 30, 30]);
  assert.equal(nextLook({ named: null, idle: false, last: 30 }, OPTIONS), 10);
  assert.equal(nextLook({ named: null, idle: true, last: 160 }, { ...OPTIONS, longestMinutes: null }), 320);
  assert.equal(nextLook({ named: null, idle: false, last: null }, { ...OPTIONS, longestMinutes: 3 }), 3);
});

test("a planner that names the minutes has them, up to the longest, and a short look once does not shorten the next ones", () => {
  assert.equal(nextLook({ named: 4, idle: true, last: 20 }, OPTIONS), 4);
  assert.equal(nextLook({ named: 90, idle: false, last: 10 }, OPTIONS), 30);
  assert.equal(nextLook({ named: null, idle: true, last: 2 }, OPTIONS), 10);
});

test("nothing is due while the agent has done nothing", () => {
  assert.equal(why(node(...PLANNED), { calls: 0, spoke: true }, { now: 600 * MINUTE }), null);
});

test("with a plan only the minutes since the last review make one due, however many calls there were", () => {
  const looksAfter = (minutes) => node(...PLANNED, { op: "review", minutes });
  assert.equal(why(looksAfter(10), { calls: 5000 }, { now: 10 * MINUTE - 1 }), null);
  assert.equal(why(looksAfter(10), {}, { now: 10 * MINUTE }), "minutes");
  assert.equal(why(looksAfter(20), {}, { now: 19 * MINUTE }), null);
  assert.equal(why(looksAfter(20), {}, { now: 20 * MINUTE }), "minutes");
  assert.equal(why(node(...PLANNED), {}, { now: 10 * MINUTE }), "minutes", "the option's, when nothing was set");
});

test("a message of the user makes one due at once", () => {
  assert.equal(why(node(...PLANNED), { spoke: true }), "message");
});

test("a split is asked for by the calls on a task as soon as there are so many, long before the minutes are due", () => {
  const plan = node(...PLANNED, { op: "review", minutes: 30 });
  assert.equal(why(plan, { taskCalls: 99 }, { now: MINUTE }), null);
  assert.equal(why(plan, { taskCalls: 100 }, { now: MINUTE }), "large");
});

test("a task of many calls, or an agent corrected many times, asks whether to split", () => {
  assert.deepEqual(reviewDue({ node: node(...PLANNED), work: work({ taskCalls: 100 }), now: 0, options: OPTIONS }), { why: "large", split: true });
  assert.deepEqual(reviewDue({ node: node(...PLANNED), work: work({ corrections: 3 }), now: 0, options: OPTIONS }), { why: "corrected", split: true });
  assert.equal(why(node(...PLANNED), { taskCalls: 1000, corrections: 9 }, { options: { callsBeforeSplit: null, correctionsBeforeSplit: null } }), null);
});

test("after a failed review the next step tries again, then ever later ones", () => {
  const failed = (failures, calls) => why(node(), { looked: false, failures, calls });
  assert.deepEqual([failed(1, 1), failed(3, 3), failed(3, 4), failed(30, 9), failed(30, 10)], ["start", null, "start", null, "start"]);
});

const gate = (input) => gateOf({ judged: true, worked: input.acted !== false, acted: true, open: 0, refusals: 0, held: 0, cut: false, asks: false, ...input }, OPTIONS);

test("a text is kept as one line of a known length", () => {
  assert.equal(oneLine(" a\n b "), "a b");
  assert.equal(oneLine("x".repeat(LINE_CHARS)).length, LINE_CHARS);
  assert.equal(oneLine("x".repeat(LINE_CHARS + 1)), `${"x".repeat(LINE_CHARS)}…`);
});

test("the first request, and the first after a delivery, starts a piece of work; one in between belongs to it", () => {
  const asked = { op: "request", text: "Go." };
  assert.equal(startsWork(node()), true);
  assert.equal(startsWork(node(asked)), false);
  assert.equal(startsWork(node(asked, { op: "delivered" })), true);
  assert.equal(startsWork(node(asked, { op: "delivered" }, asked)), false);
});

test("work done in an earlier turn of the same piece of work is not talk", () => {
  assert.equal(gate({ acted: false, worked: true }), "review");
});

test("an answer that is not judged goes as it is, whatever it says", () => {
  for (const input of [{}, { acted: false }, { acted: false, asks: true }, { open: 2 }, { asks: true }, { cut: true }]) assert.equal(gate({ judged: false, ...input }), "pass");
});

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
  assert.equal(gateOf({ judged: true, worked: true, acted: true, open: 2, refusals: 0, held: 0, cut: false, asks: false }, { ...OPTIONS, ruleRefusals: 0 }), "review");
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

test("a review's record keeps what the planner thought at each request, up to its room", () => {
  assert.deepEqual(withThought([], " It is on task 2.\n"), ["It is on task 2."]);
  assert.deepEqual(withThought(["a"], " "), ["a"], "one that did not think adds nothing");
  const long = withThought(["a"], "b".repeat(THOUGHT_CHARS));
  assert.equal(long[1], `${"b".repeat(THOUGHT_CHARS - 1)}… [1 more characters not kept]`);
  assert.equal(withThought(long, "more")[2], "… [4 more characters not kept]");
});

test("an agent warned of its compactions may answer with tasks open: its planner judges, and no rule refuses it", () => {
  const input = { judged: true, worked: true, acted: true, open: 2, refusals: 0, held: 0, cut: false, asks: false };
  assert.equal(gateOf(input, OPTIONS), "refuse");
  assert.equal(gateOf({ ...input, warned: true }, OPTIONS), "review");
  assert.equal(gateOf({ ...input, warned: true, cut: true }, OPTIONS), "refuse", "a cut reply is no answer");
});

test("how often is said in words", () => {
  assert.deepEqual([1, 2, 3].map(timesText), ["once", "twice", "3 times"]);
});
