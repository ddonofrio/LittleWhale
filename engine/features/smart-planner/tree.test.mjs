import assert from "node:assert/strict";
import { test } from "node:test";
import { applyOp, currentTask, emptyTree, isPlanned, leftAlready, leftItems, leftTasks, MAX_NOTES, openTasks, returnedTasks, servants, tasksBeyond, todosOf } from "./tree.mjs";

/** The tree after operations on one agent, each at its place in time (1, 2, …) unless it says when. */
const after = (...ops) => ops.reduce((tree, op, index) => applyOp(tree, { agent: "a", at: index + 1, ...op }), emptyTree());
const open = { op: "open", name: "lead" };
const tasks = (...titles) => ({ op: "tasks", tasks: titles.map((title) => ({ title, detail: `${title} it` })) });
const shown = (tree) => tree.agents.a.tasks.map((task) => `${task.id} ${task.title} ${task.status}`);

test("the first of the tasks written is the current one, from that moment", () => {
  const tree = after(open, tasks("One", "Two"));
  assert.deepEqual(shown(tree), ["1 One current", "2 Two pending"]);
  assert.equal(currentTask(tree.agents.a).startedAt, 2);
});

test("a task that ends makes the next open one current, with a time of its own", () => {
  const tree = after(open, tasks("One", "Two"), { op: "mark", task: 1, status: "done", outcome: "made it", calls: 4 });
  assert.deepEqual(shown(tree), ["1 One done", "2 Two current"]);
  assert.deepEqual([tree.agents.a.tasks[0].outcome, tree.agents.a.tasks[0].calls, currentTask(tree.agents.a).startedAt], ["made it", 4, 3]);
});

test("with the last task ended there is no current task and none is open", () => {
  const tree = after(open, tasks("One"), { op: "mark", task: 1, status: "cancelled", outcome: "not needed" });
  assert.equal(currentTask(tree.agents.a), null);
  assert.deepEqual(openTasks(tree.agents.a), []);
});

test("tasks written again keep the ended ones, their numbers, and the time of the one still current", () => {
  const tree = after(open, tasks("One", "Two", "Three"), { op: "mark", task: 1, status: "done" }, tasks("two", "Four", "Three"));
  assert.deepEqual(shown(tree), ["1 One done", "2 two current", "5 Four pending", "3 Three pending"]);
  assert.equal(currentTask(tree.agents.a).startedAt, 3);
});

test("what was finished before there was a plan is in it as done, and the first task left is the current one", () => {
  const finished = [{ title: "Dig", outcome: "dug" }];
  const tree = after(open, { ...tasks("Walls", "Roof"), finished });
  assert.deepEqual(shown(tree), ["1 Dig done", "2 Walls current", "3 Roof pending"]);
  assert.equal(tree.agents.a.tasks[0].outcome, "dug");
  assert.deepEqual(shown(applyOp(tree, { ...tasks("Roof"), finished: [{ title: "walls", outcome: "four" }, ...finished], agent: "a", at: 9 })), ["1 Dig done", "2 Walls done", "3 Roof current"]);
  assert.deepEqual(shown(after(open, { op: "tasks", tasks: [], finished })), ["1 Dig done"]);
});

test("tasks written again with another first make that one current", () => {
  const tree = after(open, tasks("One", "Two"), tasks("Zero", "One"));
  assert.deepEqual(shown(tree), ["3 Zero current", "1 One pending"]);
  assert.equal(currentTask(tree.agents.a).startedAt, 3);
});

test("tasks are added at the end, or before an open one, which then waits", () => {
  assert.deepEqual(shown(after(open, tasks("One", "Two"), { op: "add", tasks: [{ title: "Three" }] })), ["1 One current", "2 Two pending", "3 Three pending"]);
  assert.deepEqual(shown(after(open, tasks("One", "Two"), { op: "add", before: 1, tasks: [{ title: "First" }] })), ["3 First current", "1 One pending", "2 Two pending"]);
  assert.deepEqual(shown(after(open, tasks("One"), { op: "mark", task: 1, status: "done" }, { op: "add", before: 1, tasks: [{ title: "More" }] })), ["1 One done", "2 More current"]);
});

test("another task can be made the current one, and an ended one opened again", () => {
  const tree = after(open, tasks("One", "Two"), { op: "mark", task: 1, status: "done", outcome: "x" }, { op: "mark", task: 1, status: "current" });
  assert.deepEqual(shown(tree), ["1 One current", "2 Two pending"]);
  assert.equal(tree.agents.a.tasks[0].outcome, "");
});

test("a changed task keeps its time", () => {
  const task = currentTask(after(open, tasks("One"), { op: "change", task: 1, title: "Uno", detail: "new" }).agents.a);
  assert.deepEqual([task.title, task.detail, task.startedAt], ["Uno", "new", 2]);
});

test("what an agent leaves is given once: a delivery empties the list and marks the tasks left", () => {
  const before = after(open, tasks("One"), { op: "leave", text: "a key" }, { op: "mark", task: 1, status: "blocked", outcome: "a key" });
  assert.deepEqual([before.agents.a.pending.map((item) => item.text), leftTasks(before.agents.a).map((task) => task.id)], [["a key"], [1]]);
  const node = applyOp(before, { op: "delivered", agent: "a", at: 9 }).agents.a;
  assert.deepEqual([node.pending, leftTasks(node), node.closed], [[], [], "delivered"]);
});

test("an item is already left when its text is the same but for case and spacing, until it is delivered; a task that went back is no item", () => {
  const tree = after(open, tasks("One", "Two"), { op: "leave", text: "Which  colour?" }, { op: "return", tasks: [{ id: 2, title: "Two", text: "Two it" }] });
  const { a } = tree.agents;
  assert.equal(leftAlready(a, " which\ncolour? ")?.text, "Which  colour?");
  for (const text of ["Which colours?", "Two it", "Two"]) assert.equal(leftAlready(a, text), null, text);
  assert.equal(leftAlready(applyOp(tree, { op: "delivered", agent: "a", at: 9 }).agents.a, "Which colour?"), null);
});

test("the open tasks beyond a number are the last ones, but never the one the agent is on; ended ones do not count", () => {
  const titles = (tree, most) => tasksBeyond(tree.agents.a, most).map((task) => task.title);
  const tree = after(open, tasks("One", "Two", "Three", "Four"), { op: "mark", task: 1, status: "done" });
  assert.deepEqual([titles(tree, 2), titles(tree, 3), titles(tree, null)], [["Four"], [], []]);
  assert.deepEqual(titles(applyOp(tree, { op: "mark", agent: "a", at: 9, task: 4, status: "current" }), 2), ["Three"]);
});

test("tasks that go back leave the plan and wait for the parent, beside what the agent left, until the answer is delivered", () => {
  const tree = after(open, tasks("One", "Two", "Three"), { op: "leave", text: "a key" }, { op: "return", tasks: [{ id: 2, title: "Two", text: "Two. Two it" }, { id: 3, title: "Three", text: "Three. Three it" }] });
  assert.deepEqual(shown(tree), ["1 One current"]);
  assert.deepEqual(tree.agents.a.pending, [{ id: 1, text: "a key" }, { id: 2, title: "Two", text: "Two. Two it" }, { id: 3, title: "Three", text: "Three. Three it" }]);
  assert.deepEqual([leftItems(tree.agents.a).length, returnedTasks(tree.agents.a).length], [1, 2]);
  assert.deepEqual(applyOp(tree, { op: "delivered", agent: "a", at: 9 }).agents.a.pending, []);
});

test("compactions are counted over an agent's whole life, deliveries aside", () => {
  const tree = after(open, { op: "compacted" }, { op: "delivered" }, { op: "request", text: "more" }, { op: "compacted" });
  assert.equal(tree.agents.a.compactions, 2);
});

test("a plan covers the work until it is delivered; what is asked next needs one again", () => {
  const planned = after(open, { op: "goal", goal: "g" }, tasks("One"));
  assert.equal(isPlanned(planned.agents.a), true);
  assert.equal(isPlanned(after(open, tasks("One")).agents.a), false, "a goal is missing");
  const delivered = applyOp(planned, { op: "delivered", agent: "a", at: 9 });
  assert.equal(isPlanned(delivered.agents.a), false);
  const asked = applyOp(delivered, { op: "request", agent: "a", at: 10, text: "more" });
  assert.equal(asked.agents.a.closed, null);
  assert.equal(isPlanned(applyOp(asked, { ...tasks("Two"), agent: "a", at: 11 }).agents.a), true);
});

test("a planner keeps its newest notes", () => {
  const tree = after(open, ...Array.from({ length: MAX_NOTES + 3 }, (_, index) => ({ op: "note", text: `n${index}` })));
  assert.deepEqual([tree.agents.a.notes.length, tree.agents.a.notes[0]], [MAX_NOTES, "n3"]);
});

test("an agent's servants are those launched for a task of its", () => {
  let tree = after(open, tasks("One", "Two"));
  for (const [agent, task] of [["b", 1], ["c", 2], ["d", 1]]) tree = applyOp(tree, { op: "open", agent, at: 5, name: agent, parent: "a", serves: { agent: "a", task } });
  assert.deepEqual(servants(tree, "a", 1).map((node) => node.name), ["b", "d"]);
});

test("an operation on an unknown agent, or an unknown one, changes nothing", () => {
  const tree = after(open);
  assert.equal(applyOp(tree, { op: "goal", agent: "z", goal: "x" }), tree);
  assert.equal(applyOp(tree, { op: "constructor", agent: "a" }), tree);
  assert.equal(applyOp(tree, { ...open, agent: "a", name: "again" }), tree);
});

test("the tasks read as a todo list", () => {
  const tree = after(open, tasks("One", "Two", "Three"), { op: "mark", task: 1, status: "blocked" });
  assert.deepEqual(todosOf(tree.agents.a), [{ content: "1. One (left for its parent)", status: "completed" }, { content: "2. Two", status: "in_progress" }, { content: "3. Three", status: "pending" }]);
});
