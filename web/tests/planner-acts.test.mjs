// What a run's journal says a planner did (public/planner-acts.js), from the planner's records in a trace: a review
// with its thoughts, its decisions, and what it told the agent, and what the harness did by rule. e2e/plan.e2e.mjs
// shows it drawn.
import assert from "node:assert/strict";
import { test } from "node:test";
import { foldLooks, plannerActs } from "../public/planner-acts.js";

let at = 0;
const record = (kind, data = {}, sessionId = "s1") => ({ sessionId, type: "plugin:littlewhale/smart-planner", seq: (at += 1), time: at, data: { kind, ...data } });
const ok = (tool, args = {}) => ({ tool, args, ok: true });
const finish = ok("finish_review", { after_minutes: 1 });
const review = (decided, data = {}) => record("review", { review: "step", why: "minutes", reason: "its time was due", number: 1, decided, thought: [], said: "", error: null, ...data });

test("a review says why it ran, what the planner thought, what it decided, and what the agent was told", () => {
  const [act, ...rest] = plannerActs([
    record("reviewing"),
    record("task", { text: "lead: task 1 done" }),
    review([ok("set_goal", { goal: "A shop." }), ok("write_tasks", { tasks: [{ title: "Walls" }, "Roof"] }), ok("mark_task", { task: 1, status: "done", outcome: "Built." }), { tool: "add_tasks", args: {}, ok: false }, ok("message_agent", { kind: "help", line: "Use brick." }), finish], { thought: ["It needs", "a plan."] }),
    record("told", { what: "help", message: "Hi, this is your planner. Use brick.", text: "lead was told by its planner: …" }),
  ]);
  assert.deepEqual(rest, [], "the task it marked is one of its decisions, and the message is its own");
  assert.deepEqual([act.kind, act.session, act.reason, act.thought, act.idle], ["review", "s1", "its time was due", "It needs\n\na plan.", false]);
  assert.deepEqual(act.decided, ["Goal: A shop.", "Wrote 2 tasks: Walls; Roof", "Task 1 is done: Built.", "Looks again after 1 minute"]);
  assert.deepEqual(act.told, { word: "Help", text: "Hi, this is your planner. Use brick." });
});

test("every decision has its line, whatever a small model wrote in it", () => {
  const lines = (...decided) => plannerActs([review(decided, { review: "delivery" })])[0].decided;
  assert.deepEqual(lines(ok("add_tasks", { tasks: '[{"title":"Door"}]' }), ok("split_work", { why: "Too long.", done: "The floor.", parts: ["North", "South"] })), ["Added 1 task: Door", "Stopped the agent, to be split into 2 parts: Too long.", "Done: The floor.", "Part 1: North", "Part 2: South"]);
  assert.deepEqual(lines(ok("write_tasks", { finished: [{ title: "Dig", outcome: "Dug." }], tasks: [{ title: "Walls" }], answers: ["Write the report"] })), ["Wrote 1 task: Walls", "Finished before: Dig", "Not taken, as only the answer: Write the report"]);
  assert.deepEqual(lines(ok("add_tasks", { tasks: [{ title: "Door" }], answers: ["Report"] })), ["Added 1 task: Door", "Not taken, as only the answer: Report"]);
  assert.deepEqual(lines(ok("write_tasks", { finished: [], tasks: [{ title: "Walls" }, { title: "Roof" }], returned: ["Roof"] })), ["Wrote 2 tasks: Walls; Roof", "Went back to the agent that launched it, for others: Roof"]);
  assert.deepEqual(lines(ok("give_back", { done: "The floor.", parts: ["North", "South"] })), ["Gave its work back in 2 parts", "Done: The floor.", "Part 1: North", "Part 2: South"]);
  assert.deepEqual(lines(ok("let_through")), ["Let the answer through"]);
  assert.deepEqual(lines(ok("accept")), ["Agreed to drop the task"]);
  assert.deepEqual(lines(ok("accept_change", { title: "Paint it red" })), ["Changed the task to: Paint it red"]);
  assert.deepEqual(lines(ok("refuse", { why: "It is needed." })), ["Refused: It is needed."]);
  assert.deepEqual(lines(ok("finish_review", { note: "Check the roof." })), ["Note to itself: Check the roof."]);
  assert.deepEqual(lines(ok("message_agent", { line: "Use brick." })), ["Message to the agent: Use brick."], "one that was never told is said here");
  assert.deepEqual(plannerActs([review([], { error: "it did not decide" })])[0].decided, ["Failed: it did not decide"]);
});

test("an answer sent back is with the review that sent it back, and one held by a rule is an entry of its own", () => {
  const sent = plannerActs([review([ok("send_back", { message: "Paint it." })], { review: "delivery" }), record("held", { by: "planner", message: "Not yet. Paint it." })]);
  assert.deepEqual(sent.map((act) => [act.decided, act.told]), [[["Sent the answer back"], { word: "Sent back", text: "Not yet. Paint it." }]]);
  const held = plannerActs([review([finish]), record("held", { by: "rule", message: "Two tasks are open." })]);
  assert.deepEqual(held.map((act) => [act.kind, act.idle ?? act.title, act.text ?? null]), [["review", true, null], ["note", "Answer held by a rule", "Two tasks are open."]]);
});

test("a task the agent ended and what it left are entries, and so is an orientation no review gave", () => {
  const acts = plannerActs([record("task", { text: "lead: task 1 done. Now on task 2." }), record("left", { text: "lead leaves for the user: a key" }), record("told", { what: "orientation", message: "Your goal is a shop." }), record("plan", { change: {} }), record("delivery", { text: "delivered" })]);
  assert.deepEqual(acts.map((act) => [act.title, act.text]), [["", "lead: task 1 done. Now on task 2."], ["", "lead leaves for the user: a key"], ["Where it is, after its context was cut", "Your goal is a shop."]]);
});

test("a warning of a compaction is an entry beside the orientation, and so is an agent stopped for its compactions", () => {
  const acts = plannerActs([review([ok("orient", { needed: "x" })], { review: "compaction" }), record("told", { what: "orientation", message: "Here." }), record("told", { what: "compacted", message: "Compacted once." }), record("split", { compactions: 3, text: "coder was stopped" }), record("split", { text: "by its planner" })]);
  assert.deepEqual(acts.map((act) => [act.kind, act.told?.text ?? act.title, act.text ?? null]), [["review", "Here.", null], ["note", "Its context was compacted", "Compacted once."], ["note", "", "coder was stopped"]]);
});

test("a task that ended after a review was given up is shown", () => {
  const acts = plannerActs([record("reviewing"), record("task", { text: "one" }), record("reviewing"), record("task", { text: "two" }), review([finish])]);
  assert.deepEqual(acts.map((act) => act.text ?? act.kind), ["one", "review"]);
});

test("looks of one agent in a row that changed nothing are one entry, and others stay in their place", () => {
  const entries = (...events) => foldLooks(plannerActs(events).map((act) => ({ act, node: "h" })));
  const folded = entries(review([finish]), review([finish]), review([ok("set_goal", { goal: "g" }), finish]), review([finish]));
  assert.deepEqual(folded.map((entry) => [entry.act.kind, entry.act.looks?.length]), [["looks", 2], ["review", undefined], ["looks", 1]]);
  const other = { ...review([finish]), sessionId: "s2" };
  assert.deepEqual(entries(review([finish]), other, review([finish])).map((entry) => entry.act.looks.length), [1, 1, 1]);
  assert.deepEqual(foldLooks([{ at: "x" }, { at: "y" }]), [{ at: "x" }, { at: "y" }]);
});

test("only the session asked for is shown", () => {
  const events = [record("task", { text: "one" }), record("task", { text: "two" }, "s2"), { sessionId: "s2", type: "turn/start", data: {} }];
  assert.deepEqual(plannerActs(events, "s2").map((act) => act.text), ["two"]);
});
