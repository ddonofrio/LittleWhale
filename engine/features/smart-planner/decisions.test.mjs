import assert from "node:assert/strict";
import { test } from "node:test";
import { argsOf, decide, notTaken } from "./decisions.mjs";
import { toolsOf } from "./planner-texts.mjs";
import { applyOp, emptyTree } from "./tree.mjs";

const ALL = [...new Set(["step", "delivery", "cancel", "change", "compaction"].flatMap((kind) => toolsOf(kind, { child: true }).map((tool) => tool.name)))];
const plan = (...ops) => [{ op: "open", name: "lead" }, ...ops].reduce((tree, op, index) => applyOp(tree, { agent: "a", at: index + 1, ...op }), emptyTree()).agents.a;
const TWO = plan({ op: "tasks", tasks: [{ title: "One" }, { title: "Two" }] });
const did = (tool, args, { node = TWO, review = { acted: true }, offered = ALL } = {}) => decide({ node, tool, args, offered, review });

test("a goal, tasks, and a mark become operations", () => {
  assert.deepEqual(did("set_goal", '{"goal":" Ship it. "}').ops, [{ op: "goal", goal: "Ship it." }]);
  assert.deepEqual(did("write_tasks", { tasks: [{ title: "A", detail: "b", extra: 1 }, "C", { detail: "only a detail" }] }).ops, [{ op: "tasks", tasks: [{ title: "A", detail: "b" }, { title: "C", detail: "" }, { title: "only a detail", detail: "" }] }]);
  assert.deepEqual(did("write_tasks", { tasks: '["A"]' }).ops[0].tasks, [{ title: "A", detail: "" }], "a list given as its JSON");
  assert.deepEqual(did("add_tasks", { tasks: ["A"], before: "2" }).ops, [{ op: "add", tasks: [{ title: "A", detail: "" }], before: 2 }]);
  assert.deepEqual(did("mark_task", { task: 1, status: "Done", outcome: "x" }).ops, [{ op: "mark", task: 1, status: "done", outcome: "x" }]);
});

test("finished tasks written again are left out, and said so", () => {
  const node = applyOp({ agents: { a: TWO } }, { op: "mark", agent: "a", at: 9, task: 1, status: "done" }).agents.a;
  const outcome = did("write_tasks", { tasks: ["one", "Two", "Three"] }, { node });
  assert.deepEqual(outcome.ops[0].tasks.map((task) => task.title), ["Two", "Three"]);
  assert.match(outcome.answer, /Left out, as they have ended: one\./);
  assert.equal(did("write_tasks", { tasks: ["One"] }, { node }).ok, false);
});

test("a review ends with when to look again, and with a note when one is given", () => {
  const outcome = did("finish_review", { after_calls: "8", after_minutes: 0, note: "watch the colours" });
  assert.deepEqual(outcome.ops, [{ op: "note", text: "watch the colours" }, { op: "review", afterCalls: 8, afterMinutes: null }]);
  assert.deepEqual(outcome.end, { how: "finished" });
});

test("letting an answer through asks once to settle the open tasks, unless the agent only talked", () => {
  const review = { acted: true };
  const first = did("let_through", {}, { review });
  assert.equal(first.ok, false);
  assert.match(first.answer, /^Still open: 1\. One; 2\. Two\./);
  assert.deepEqual(did("let_through", {}, { review }).end, { how: "through" });
  assert.deepEqual(did("let_through", {}, { review: { acted: false } }).end, { how: "through" });
});

test("what ends a review carries what it says", () => {
  assert.deepEqual(did("send_back", { message: "Two is missing." }).end, { how: "back", message: "Two is missing." });
  assert.deepEqual(did("split_work", { why: "large", parts: ["a", " ", "b"] }).end, { how: "split", why: "large", parts: ["a", "b"] });
  assert.deepEqual(did("refuse", { why: "no" }).end, { how: "refused", why: "no" });
  assert.deepEqual(did("orient", { needed: "x" }).end, { how: "oriented", needed: "x", keep: "" });
  assert.deepEqual(did("accept_change", { title: "New", detail: "d" }).ops, [{ op: "change", task: 1, title: "New", detail: "d" }]);
  assert.deepEqual(did("message_agent", { kind: "ask", line: "Hm." }).say, { kind: "ask", line: "Hm." });
});

test("a call that cannot be done has no effect and says how to correct it", () => {
  for (const [tool, args, answer] of [
    ["set_goal", {}, /^goal is missing/],
    ["set_goal", "{", /not valid JSON/],
    ["mark_task", { task: 9, status: "done" }, /^There is no task 9\. The tasks are: 1\. One; 2\. Two\./],
    ["mark_task", { task: 1, status: "finished" }, /^status has to be one of: done, cancelled, blocked, current\./],
    ["mark_task", { task: 1, status: "blocked" }, /what is missing/],
    ["write_tasks", { tasks: [{}] }, /needs a title/],
    ["message_agent", { kind: "shout", line: "x" }, /help, ask, firm/],
  ]) {
    const outcome = did(tool, args);
    assert.deepEqual([outcome.ok, outcome.ops, outcome.end], [false, [], null], tool);
    assert.match(outcome.answer, answer);
  }
  assert.match(did("set_goal", { goal: "x" }, { offered: ["orient"] }).answer, /^There is no tool set_goal here\. Your tools are: orient\.$/);
});

test("what a tool does not take is said, with the tool that does it, and has no effect", () => {
  const outcome = did("write_tasks", { tasks: [{ title: "One", status: "left", outcome: "no network" }, { title: "Three" }, {}] });
  assert.deepEqual([outcome.ok, outcome.whole], [true, false]);
  assert.deepEqual(outcome.ops, [{ op: "tasks", tasks: [{ title: "One", detail: "" }, { title: "Three", detail: "" }] }]);
  assert.equal(outcome.answer, "Tasks written. Open now: 1. One; 4. Three. A task here has only a title and a detail: its status and outcome were not taken. Set where a task stands with mark_task. 1 without a title was left out.");
  assert.equal(notTaken("set_goal", { goal: "x", priority: "high" }), "set_goal takes no priority, so it was not taken.");
  assert.match(did("mark_task", { task: 2, status: "current", outcome: "not run yet" }).answer, /^Task 2 is current\. A current task has no outcome, so it was not taken\. What the agent has to know, tell it with message_agent\.$/);
  for (const [tool, args] of [["write_tasks", { tasks: ["A", { title: "B", detail: "b", note: "" }] }], ["finish_review", { after_calls: 5, after_minutes: 5 }], ["mark_task", { task: 1, status: "done", outcome: "x" }], ["add_tasks", { tasks: [{ title: "A", before: 2 }] }]]) assert.equal(notTaken(tool, args), "", tool);
});

test("a place for new tasks is taken where a planner writes it, and one that is no open task is refused", () => {
  assert.equal(did("add_tasks", { tasks: [{ title: "A", before: 2 }] }).ops[0].before, 2);
  assert.match(did("add_tasks", { tasks: ["A"], before: 2 }).answer, /^Tasks added\. Open now: 1\. One; 3\. A; 2\. Two\.$/);
  const refused = did("add_tasks", { tasks: ["A"], before: 9 });
  assert.deepEqual([refused.ok, refused.ops], [false, []]);
  assert.match(refused.answer, /^before has to be the number of an open task, and 9 is none\. Open now: 1\. One; 2\. Two\./);
});

test("arguments are an object, or the text of one", () => {
  assert.deepEqual([argsOf('{"a":1}'), argsOf({ a: 1 }), argsOf(""), argsOf("[1]"), argsOf("x")], [{ a: 1 }, { a: 1 }, {}, null, null]);
});
