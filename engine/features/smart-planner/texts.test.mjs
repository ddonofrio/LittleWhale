import assert from "node:assert/strict";
import { test } from "node:test";
import { chatText, ENDS, parentOf, requestsText, REVIEWS, reviewText, systemText, TOOLS, toolsOf } from "./planner-texts.mjs";
import { answerText, askText, currentText, finishedText, firmText, helpText, leftText, orientationText, refusedText, reviewLine, sentBackText, TOOL_ANSWERS } from "./texts.mjs";
import { applyOp, emptyTree } from "./tree.mjs";

const treeOf = (...ops) => ops.reduce((tree, op, index) => applyOp(tree, { agent: "a", at: index + 1, ...op }), emptyTree());
const TASKS = { op: "tasks", tasks: [{ title: "One", detail: "First." }, { title: "Two", detail: "" }] };
const EMPTY = treeOf({ op: "open", name: "lead" }, { op: "request", text: "Go." });

test("a planner is told who its agent is, whose work it does, and one job", () => {
  for (const kind of REVIEWS) {
    const text = systemText(kind, { name: "coder-1", parent: "lead, the agent that launched it" });
    assert.match(text, /^You are the planner of one agent, coder-1\. [^\n]* Its work comes from lead, the agent that launched it\.\n/);
    assert.equal(text.match(/^# Your job now: /gm).length, 1);
    assert.doesNotMatch(text, /\{\{/);
    assert.ok(text.length < 2800, `${kind} is ${text.length} characters`);
  }
  assert.equal(parentOf(EMPTY.agents.a, EMPTY), "the user");
});

test("each review offers only its own tools, one of which ends it, and only a launched agent can be split", () => {
  for (const kind of REVIEWS) {
    const names = toolsOf(kind, { child: true }).map((tool) => tool.name);
    assert.ok(names.some((name) => ENDS.has(name)), kind);
    assert.ok(names.length <= 7);
    assert.ok(!toolsOf(kind, { child: false }).some((tool) => tool.name === "split_work"));
  }
  const offered = new Set(REVIEWS.flatMap((kind) => toolsOf(kind, { child: true }).map((tool) => tool.name)));
  assert.deepEqual([...offered].sort(), Object.keys(TOOLS).sort());
  // A small model leaves out what is not required: only what a call can do without is left so.
  const optional = Object.entries(TOOLS).flatMap(([name, tool]) => Object.keys(tool.properties).filter((key) => tool.required && !tool.required.includes(key)).map((key) => `${name}.${key}`));
  assert.deepEqual(optional.sort(), ["add_tasks.before", "finish_review.note", "orient.keep"]);
});

test("a review holds what was asked, the plan, what is left, the notes, and last what happened", () => {
  const tree = treeOf({ op: "open", name: "lead" }, { op: "request", text: "Go." }, { op: "goal", goal: "All of it." }, TASKS, { op: "mark", task: 1, status: "done", outcome: "made\nwell" }, { op: "leave", text: "a key" }, { op: "note", text: "blue" });
  const helped = applyOp(tree, { op: "open", agent: "b", name: "coder-1", parent: "a", serves: { agent: "a", task: 2 }, at: 20 });
  const { before, after } = reviewText({ tree: helped, node: helped.agents.a, calls: 3, now: 5 + 120_000, happened: "It wants to deliver.", requestChars: 1000, agentTools: ["read", "bash"] });
  assert.equal(before, "# Its tools\n\nread, bash\n\n# What it was asked\n\nGo.");
  assert.equal(after, [
    "# Its plan", "", "Goal: All of it.", "Tasks:", "1. [done] One -> made well", "2. [current, 3 calls, 2 minutes] Two", "   Launched for it: coder-1 working",
    "Left for whoever gave it the work:", "- a key", "Your notes:", "- blue", "", "# What happened", "", "It wants to deliver.",
  ].join("\n"));
});

test("the chat says how much of it is left out", () => {
  assert.equal(chatText(["user: Go.", "agent: Ok."], 0), "# Its chat\n\nuser: Go.\nagent: Ok.");
  assert.match(chatText([], 3), /^# Its chat\n\n\(Its 3 oldest messages are left out;/);
});

test("what was asked keeps the first request and the newest ones when it is too long", () => {
  assert.equal(requestsText(["a"], 10), "a");
  assert.equal(requestsText(["first", "second", "third"], 100), "first\n\nThen: second\n\nThen: third");
  assert.equal(requestsText(["first", "x".repeat(50), "third"], 10), "first\n\nThen: (1 more messages)\n\nThen: third");
});

const NODE = treeOf({ op: "open", name: "lead" }, TASKS).agents.a;

test("an agent is told its current task and how to end it", () => {
  assert.equal(currentText(NODE), "Your current task (task 1 of 2): One. First.\nWhen its result is there, call task_done.");
  assert.equal(TOOL_ANSWERS.finished(NODE), finishedText(NODE));
});

test("the planner's messages name the task, and still say something without one", () => {
  assert.match(askText("Hm.", NODE), /"One"/);
  assert.match(firmText("Hm.", NODE), /go back to your current task, "One"/);
  assert.match(askText("Hm.", EMPTY.agents.a), /is this part of what you were asked\?/);
});

test("help says that it is help, and that the task stays", () => {
  assert.equal(helpText("Read the log first.", NODE), 'This is your planner, with help for your current task, "One": Read the log first. Use it as far as it fits what you see. The task stays the same.');
  assert.equal(helpText("Read the log first.", EMPTY.agents.a), "This is your planner, with help for your work: Read the log first. Use it as far as it fits what you see.");
});

test("an agent about to answer is told that its next message is all that arrives, and who reads it", () => {
  const child = { ...NODE, parent: "root" };
  assert.equal(finishedText(NODE), "No task is left. Your next message is your answer to the user, and the only one they read. Write it whole: what you did, and everything they need of what came out of it, also what you wrote before.");
  assert.match(answerText(child), /^Your next message is your answer to whoever launched you,/);
  assert.ok(firmText("Hm.", EMPTY.agents.a).endsWith(`Stop here. ${answerText(EMPTY.agents.a)}`));
  // With nothing open too: the planner may have sent the agent back to work, not to write.
  for (const held of [refusedText(child), sentBackText("Two is missing.", child), sentBackText("Start.", { ...EMPTY.agents.a, parent: "root" })]) assert.match(held, /What you just wrote did not reach whoever launched you: when the work is done, write your answer again, whole\.$/);
});

test("an orientation names the last finished tasks and counts the ones before", () => {
  const titles = Array.from({ length: 14 }, (_, index) => `T${index + 1}`);
  const node = treeOf({ op: "open", name: "lead" }, { op: "tasks", tasks: titles.map((title) => ({ title })) }, ...titles.slice(0, 13).map((_, index) => ({ op: "mark", task: index + 1, status: index === 12 ? "blocked" : "done", outcome: "ok" }))).agents.a;
  const text = orientationText(node, { needed: "", keep: "", asked: "Do it all." });
  assert.match(text, /What you were asked:\nDo it all\.\n\nAlready finished:\n- 3 earlier tasks\n- T4 \(ok\)/);
  assert.match(text, /- left for later: T13 \(ok\)\n\nYour current task \(task 14 of 14\): T14/);
  assert.match(orientationText(EMPTY.agents.a, { needed: "x", keep: "", asked: null }), /Go on with the work you were given\.$/);
});

test("what an agent leaves is empty when it leaves nothing", () => {
  assert.equal(leftText(NODE), "");
  assert.equal(leftText(NODE, { reviewed: false }), "(This answer was not reviewed: the planner could not be reached.)");
});

test("a review's line says why it ran, what it decided, what it read, and what it cost", () => {
  const line = reviewLine({
    name: "lead", number: 3, why: "calls", decided: [{ ok: false, tool: "set_goal", args: {} }, { ok: true, tool: "mark_task", args: { task: 1, status: "done", outcome: "made" } }],
    shown: { messages: 5, dropped: 2, tokens: 900, window: 100_000 }, usage: { input: 1000, output: 20 }, requests: 1, ms: 1234, error: null,
  });
  assert.equal(line, "Planner of lead, review 3 (its calls were due): task 1 done: made. Read 5 messages (2 older left out), about 900 of 100000 tokens; 1 request, 1000 in, 20 out, 1.2 s.");
});
