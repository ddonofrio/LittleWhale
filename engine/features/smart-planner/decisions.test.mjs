import assert from "node:assert/strict";
import { test } from "node:test";
import { argsOf, decide, notTaken } from "./decisions.mjs";
import { toolsOf } from "./planner-texts.mjs";
import { applyOp, emptyTree } from "./tree.mjs";

const ALL = [...new Set(["step", "delivery", "cancel", "change", "compaction", "return"].flatMap((kind) => toolsOf(kind, { child: true }).map((tool) => tool.name)))];
const plan = (...ops) => [{ op: "open", name: "lead" }, ...ops].reduce((tree, op, index) => applyOp(tree, { agent: "a", at: index + 1, ...op }), emptyTree()).agents.a;
const TWO = plan({ op: "tasks", tasks: [{ title: "One" }, { title: "Two" }] });
const change = (title, detail = "") => ({ title, detail, result: "change" });
const did = (tool, args, { node = TWO, review = { acted: true }, offered = ALL, most = null } = {}) => decide({ node, tool, args, offered, most, review });

test("a goal, tasks, and a mark become operations", () => {
  assert.deepEqual(did("set_goal", '{"goal":" Ship it. "}').ops, [{ op: "goal", goal: "Ship it." }]);
  assert.deepEqual(did("write_tasks", { tasks: [{ ...change("A", "b"), extra: 1 }, { title: "C", result: "Finding" }, { detail: "only a detail", result: "change" }] }).ops, [{ op: "tasks", tasks: [{ title: "A", detail: "b" }, { title: "C", detail: "" }, { title: "only a detail", detail: "" }], finished: [] }]);
  assert.deepEqual(did("write_tasks", { tasks: JSON.stringify([change("A")]) }).ops[0].tasks, [{ title: "A", detail: "" }], "a list given as its JSON");
  assert.deepEqual(did("add_tasks", { tasks: [change("A")], before: "2" }).ops, [{ op: "add", tasks: [{ title: "A", detail: "" }], before: 2 }]);
  assert.deepEqual(did("mark_task", { task: 1, status: "Done", outcome: "x" }).ops, [{ op: "mark", task: 1, status: "done", outcome: "x" }]);
});

test("finished tasks written again are left out, and said so", () => {
  const node = applyOp({ agents: { a: TWO } }, { op: "mark", agent: "a", at: 9, task: 1, status: "done" }).agents.a;
  const outcome = did("write_tasks", { tasks: ["one", "Two", "Three"].map((title) => change(title)) }, { node });
  assert.deepEqual(outcome.ops[0].tasks.map((task) => task.title), ["Two", "Three"]);
  assert.match(outcome.answer, /Left out, as they have ended: one\./);
  assert.equal(did("write_tasks", { tasks: [change("One")] }, { node }).ok, false);
});

test("what the agent had finished goes into the plan with the tasks left, and takes nothing off it when it comes alone", () => {
  const finished = [{ title: "Dig", outcome: "dug" }, "Fence", {}];
  assert.deepEqual(did("write_tasks", { finished, tasks: [change("dig"), change("Walls")] }).ops, [{ op: "tasks", tasks: [{ title: "Walls", detail: "" }], finished: [{ title: "Dig", outcome: "dug" }, { title: "Fence", outcome: "" }] }]);
  const alone = did("write_tasks", { finished: [{ title: "one", outcome: "made" }], tasks: [] });
  assert.deepEqual(alone.ops, [{ op: "tasks", tasks: [{ title: "Two", detail: "" }], finished: [{ title: "one", outcome: "made" }] }]);
  assert.equal(alone.answer, "Tasks written. Open now: 2. Two.");
});

test("a task whose only result is the answer is not taken, says why, and stays out when it is given another result", () => {
  const review = { acted: true };
  const answer = { title: "Write the report", detail: "All of it.", result: "answer" };
  const some = did("write_tasks", { tasks: [change("Walls"), answer] }, { review });
  assert.deepEqual([some.ok, some.whole, some.ops[0].tasks.map((task) => task.title)], [true, true, ["Walls"]], "nothing the planner has to correct");
  assert.equal(some.answer, "Tasks written. Open now: 3. Walls. Not taken, as the agent writes its answer by itself once no task is left: Write the report.");
  assert.deepEqual(some.args, { finished: [], tasks: [{ title: "Walls", detail: "" }], answers: ["Write the report"] });
  for (const [tool, tasks] of [["write_tasks", [answer]], ["add_tasks", [answer]], ["add_tasks", [{ ...answer, title: "write the REPORT", result: "finding" }]]]) {
    const outcome = did(tool, { tasks }, { review });
    assert.deepEqual([outcome.ok, outcome.ops], [false, []]);
    assert.match(outcome.answer, /^Not taken, as the agent writes its answer by itself once no task is left: write the report\. /i);
  }
  assert.equal(did("add_tasks", { tasks: [{ ...answer, title: "Report", result: "change" }] }).ok, true, "a report that is a file of the work is a change");
});

test("a task that does not say what its result is takes no effect, and names itself", () => {
  const outcome = did("write_tasks", { tasks: [change("A"), "B", { title: "C", result: "report" }] });
  assert.deepEqual([outcome.ok, outcome.ops], [false, []]);
  assert.equal(outcome.answer, "Each task has to say what its result is, one of: change, finding, answer. Missing for: B; C. Call the tool again with all the tasks.");
});

test("a review ends with when to look again, and with a note when one is given", () => {
  const node = plan({ op: "goal", goal: "g" }, { op: "tasks", tasks: [{ title: "One" }] });
  const outcome = did("finish_review", { after_minutes: "8", note: "watch the colours" }, { node });
  assert.deepEqual([outcome.ops, outcome.end], [[{ op: "note", text: "watch the colours" }], { how: "finished", minutes: 8 }]);
  assert.deepEqual(did("finish_review", {}, { node }).end, { how: "finished", minutes: null });
});

test("a review that would end with no plan for the work is told once to write one", () => {
  const review = { acted: true };
  const node = plan();
  const first = did("finish_review", {}, { node, review });
  assert.deepEqual([first.ok, first.end], [false, null]);
  assert.match(first.answer, /^This work has no plan yet\./);
  assert.deepEqual(did("finish_review", {}, { node, review }).end, { how: "finished", minutes: null });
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
  assert.deepEqual(did("split_work", { why: "large", parts: ["a", " ", "b"] }).end, { how: "split", why: "large", done: "", parts: ["a", "b"] });
  assert.equal(did("split_work", { why: "large", done: ["Dug.", "Walls in a.txt."], parts: ["b"] }).end.done, "Dug.\nWalls in a.txt.", "a list of what is done is lines");
  assert.deepEqual(did("give_back", { done: " Half. ", parts: ["a", "b"] }).end, { how: "returned", parts: ["a", "b"], done: "Half." });
  assert.equal(did("give_back", { done: "" }).ok, false, "work that goes back needs its parts");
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
  const outcome = did("write_tasks", { tasks: [{ ...change("One"), status: "left", outcome: "no network" }, change("Three"), {}] });
  assert.deepEqual([outcome.ok, outcome.whole], [true, false]);
  assert.deepEqual(outcome.ops, [{ op: "tasks", tasks: [{ title: "One", detail: "" }, { title: "Three", detail: "" }], finished: [] }]);
  assert.equal(outcome.answer, "Tasks written. Open now: 1. One; 4. Three. A task here has only a title, a detail, and a result: its status and outcome were not taken. Set where a task stands with mark_task. 1 without a title was left out.");
  assert.equal(notTaken("set_goal", { goal: "x", priority: "high" }), "set_goal takes no priority, so it was not taken.");
  assert.match(did("mark_task", { task: 2, status: "current", outcome: "not run yet" }).answer, /^Task 2 is current\. A current task has no outcome, so it was not taken\. What the agent has to know, tell it with message_agent\.$/);
  for (const [tool, args] of [["write_tasks", { finished: [], tasks: ["A", { ...change("B", "b"), note: "" }] }], ["finish_review", { after_minutes: 5 }], ["mark_task", { task: 1, status: "done", outcome: "x" }], ["add_tasks", { tasks: [{ title: "A", before: 2 }] }]]) assert.equal(notTaken(tool, args), "", tool);
});

test("a place for new tasks is taken where a planner writes it, and one that is no open task is refused", () => {
  assert.equal(did("add_tasks", { tasks: [{ ...change("A"), before: 2 }] }).ops[0].before, 2);
  assert.match(did("add_tasks", { tasks: [change("A")], before: 2 }).answer, /^Tasks added\. Open now: 1\. One; 3\. A; 2\. Two\.$/);
  const refused = did("add_tasks", { tasks: [change("A")], before: 9 });
  assert.deepEqual([refused.ok, refused.ops], [false, []]);
  assert.match(refused.answer, /^before has to be the number of an open task, and 9 is none\. Open now: 1\. One; 2\. Two\./);
});

const BACK = "went back to whoever launched it, for fresh agents, and are no longer part of its plan";

test("tasks beyond the most an agent has go back, whole, and the planner reads what was kept and what went back", () => {
  const tasks = ["A", "B", "C", "D"].map((title) => change(title, `${title} it`));
  const outcome = did("write_tasks", { tasks }, { most: 2 });
  assert.deepEqual(outcome.ops[1], { op: "return", tasks: [{ id: 5, title: "C", text: "C. C it" }, { id: 6, title: "D", text: "D. D it" }] });
  assert.equal(outcome.answer, `Tasks written. Open now: 3. A; 4. B. One agent has 2 open tasks at most, so these ${BACK}: C; D.`);
  assert.deepEqual([outcome.whole, outcome.args.returned], [true, ["C", "D"]]);
  for (const most of [4, null]) assert.equal(did("write_tasks", { tasks }, { most }).ops.length, 1, `${most}`);
});

test("a full plan sends back the new tasks at its end, or those that new ones push past the number", () => {
  assert.equal(did("add_tasks", { tasks: [change("A")] }, { most: 2 }).answer, `Tasks added. Open now: 1. One; 2. Two. One agent has 2 open tasks at most, so these ${BACK}: A.`);
  assert.equal(did("add_tasks", { tasks: [change("A")], before: 1 }, { most: 2 }).answer, `Tasks added. Open now: 3. A; 1. One. One agent has 2 open tasks at most, so these ${BACK}: Two.`);
  const node = plan({ op: "tasks", tasks: [{ title: "One" }, { title: "Two" }, { title: "Three" }] }, { op: "mark", task: 1, status: "done" });
  assert.deepEqual(did("mark_task", { task: 1, status: "current" }, { node, most: 2 }).args.returned, ["Three"], "an ended task taken up again counts");
});

test("a task that went back stays gone when room opens, and new ones are taken", () => {
  const node = plan({ op: "tasks", tasks: [{ title: "One" }, { title: "Two" }, { title: "Three" }] }, { op: "return", tasks: [{ id: 3, title: "Three", text: "Three" }] }, { op: "mark", task: 1, status: "done" });
  const why = "Not taken, as they went back to whoever launched this agent, for fresh agents: three.";
  const written = did("write_tasks", { tasks: ["Two", "three", "Four"].map((title) => change(title)) }, { node, most: 2 });
  assert.deepEqual(written.ops, [{ op: "tasks", tasks: [{ title: "Two", detail: "" }, { title: "Four", detail: "" }], finished: [] }]);
  assert.ok(written.answer.endsWith(` ${why}`), written.answer);
  const added = did("add_tasks", { tasks: [change("three")] }, { node, most: 2 });
  assert.deepEqual([added.ok, added.answer], [false, `${why} Open now: 2. Two.`]);
  assert.equal(did("add_tasks", { tasks: [change("Four"), change("three")] }, { node, most: 2 }).ok, true);
});

test("arguments are an object, or the text of one", () => {
  assert.deepEqual([argsOf('{"a":1}'), argsOf({ a: 1 }), argsOf(""), argsOf("[1]"), argsOf("x")], [{ a: 1 }, { a: 1 }, {}, null, null]);
});
