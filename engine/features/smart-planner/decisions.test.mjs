import assert from "node:assert/strict";
import { test } from "node:test";
import { argsOf, decide } from "./decisions.mjs";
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
    ["mark_task", { task: 1, status: "finished" }, /^status has to be one of: done, cancelled, left, current\./],
    ["mark_task", { task: 1, status: "left" }, /what is missing/],
    ["write_tasks", { tasks: [{}] }, /needs a title/],
    ["message_agent", { kind: "shout", line: "x" }, /help, ask, firm/],
  ]) {
    const outcome = did(tool, args);
    assert.deepEqual([outcome.ok, outcome.ops, outcome.end], [false, [], null], tool);
    assert.match(outcome.answer, answer);
  }
  assert.match(did("set_goal", { goal: "x" }, { offered: ["orient"] }).answer, /^There is no tool set_goal here\. Your tools are: orient\.$/);
});

test("arguments are an object, or the text of one", () => {
  assert.deepEqual([argsOf('{"a":1}'), argsOf({ a: 1 }), argsOf(""), argsOf("[1]"), argsOf("x")], [{ a: 1 }, { a: 1 }, {}, null, null]);
});
