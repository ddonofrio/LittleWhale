import assert from "node:assert/strict";
import { test } from "node:test";
import { chatText, deliveryHappened, ENDS, parentOf, requestsText, REVIEWS, reviewText, systemText, toolLines, TOOLS, toolsOf } from "./planner-texts.mjs";
import { answerText, askText, compactedText, currentText, finishedText, firmText, helpText, leftText, orientationText, refusedText, reviewLine, sentBackText, splitText, TOOL_ANSWERS } from "./texts.mjs";
import { applyOp, emptyTree } from "./tree.mjs";

const treeOf = (...ops) => ops.reduce((tree, op, index) => applyOp(tree, { agent: "a", at: index + 1, ...op }), emptyTree());
const TASKS = { op: "tasks", tasks: [{ title: "One", detail: "First." }, { title: "Two", detail: "" }] };
const EMPTY = treeOf({ op: "open", name: "lead" }, { op: "request", text: "Go." });

test("a planner is told who its agent is, whose work it does, and one job", () => {
  for (const kind of REVIEWS) {
    const text = systemText(kind, { name: "coder-1", parent: "lead, the agent that launched it", tools: [], place: "" });
    assert.match(text, /^You are the planner of one agent, coder-1\. [^\n]* Its work comes from lead, the agent that launched it\.\n/);
    assert.equal(text.match(/^# Your job now: /gm).length, 1);
    assert.doesNotMatch(text, /\{\{/);
    assert.ok(text.length < 2800, `${kind} is ${text.length} characters`);
  }
  assert.equal(parentOf(EMPTY.agents.a, EMPTY), "the user");
});

test("what an agent can do is a line for each tool, from its description's first sentences, and one for each agent it launches", () => {
  const text = toolLines([
    { name: "read", description: "Read a file and\nreturn its lines." },
    { name: "bash", description: `Run a command. ${"It says how to call it. ".repeat(20)}\n\nMore of it.` },
    { name: "subagent", description: "Launch another agent.\n\nThe agents:\n- scout: Scout. Answers one question.\n- checker: Checker. The one that sees." },
    { name: "bare" },
  ]).split("\n");
  assert.equal(text[0], "- read: Read a file and return its lines.");
  assert.match(text[1], /^- bash: Run a command\.( It says how to call it\.)+$/);
  assert.ok(text[1].length <= 250);
  assert.deepEqual(text.slice(2), ["- subagent: Launch another agent.", "  - scout: Scout. Answers one question.", "  - checker: Checker. The one that sees.", "- bare: "]);
});

test("a planner reads its agent's tools and place before its job, the same in every kind of review", () => {
  const input = { name: "coder-1", parent: "the user", tools: [{ name: "read", description: "Read a file." }], place: "Your commands write only inside {{here}}." };
  const starts = REVIEWS.map((kind) => systemText(kind, input).split("\n\n# Your job now: ")[0]);
  assert.equal(new Set(starts).size, 1);
  assert.ok(starts[0].endsWith("\n\n# Its tools\n\n- read: Read a file.\n\n# Where it works, as the agent is told\n\nYour commands write only inside {{here}}."));
  assert.doesNotMatch(systemText("step", { ...input, place: "" }), /Where it works/);
});

test("an answer that comes before there is a plan is judged by what was asked, with the tools that write a plan for the work left", () => {
  const input = { name: "lead", parent: "the user", tools: [], place: "" };
  const names = (planless) => toolsOf("delivery", { child: false, planless }).map((tool) => tool.name);
  assert.deepEqual(names(true), ["set_goal", "write_tasks", "let_through", "send_back"]);
  assert.deepEqual(names(false), ["mark_task", "add_tasks", "let_through", "send_back"]);
  const text = systemText("delivery", { ...input, planless: true });
  assert.match(text, /Compare it with what it was asked\. It has no plan yet, and needs one only if work is left\./);
  assert.match(text, /In the same answer write the goal with set_goal, and with write_tasks what is finished and what is left, one thing to a task\./);
  assert.doesNotMatch(text, /mark_task|add_tasks|its open tasks|\{\{/);
  assert.match(systemText("delivery", input), /with its plan\.[\s\S]*add_tasks first, one thing to a task\.[\s\S]*A task cannot go on without the user: mark it blocked[\s\S]*its open tasks stay open\.$/);
});

test("a planner is told to send a message only when the agent needs it", () => {
  const text = systemText("step", { name: "lead", parent: "the user", tools: [], place: "" });
  assert.match(text, /Each message costs the agent a step, so use message_agent only for what it lacks and needs now/);
  assert.match(text, /Of a tool, say no more than its line above says\./);
});

test("a planner is told that a task is one thing, and gives each a title and a detail", () => {
  const text = systemText("step", { name: "lead", parent: "the user", tools: [], place: "" });
  assert.match(text, /\n   - A task is one thing to do, with a result one can see\. Work that names two things, "do this and that", is two tasks, however small they are\.\n/);
  for (const name of ["write_tasks", "add_tasks"]) {
    const { properties, required } = TOOLS[name].properties.tasks.items;
    assert.deepEqual([Object.keys(properties), required], [["title", "detail"], ["title", "detail"]], name);
  }
});

test("without a plan an agent's task tools say so, and what to do", () => {
  const { a } = EMPTY.agents;
  assert.equal(TOOL_ANSWERS.nothingToReport(a), "There is no task list yet, so there is nothing to report. Go on with the work you were given, and when it is done, write your answer to the user.");
  assert.equal(TOOL_ANSWERS.nothingToAsk, "There is no task list yet: how you do the work you were given is yours to decide. Go on with it.");
  assert.equal(TOOL_ANSWERS.noted(a, null), "Noted; the user will read it with your answer. Go on with the rest.");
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
  assert.deepEqual(optional.sort(), ["add_tasks.before", "finish_review.after_minutes", "finish_review.note", "orient.keep"]);
});

test("a review holds what was asked, the plan, what is left, the notes, and last what happened", () => {
  const tree = treeOf({ op: "open", name: "lead" }, { op: "request", text: "Go." }, { op: "goal", goal: "All of it." }, TASKS, { op: "mark", task: 1, status: "done", outcome: "made\nwell" }, { op: "leave", text: "a key" }, { op: "note", text: "blue" });
  const helped = applyOp(tree, { op: "open", agent: "b", name: "coder-1", parent: "a", serves: { agent: "a", task: 2 }, at: 20 });
  const { before, after } = reviewText({ tree: helped, node: helped.agents.a, calls: 3, now: 5 + 120_000, happened: "It wants to deliver.", requestChars: 1000 });
  assert.equal(before, "# What it was asked\n\nGo.");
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

test("an agent that leaves the same thing again is told that once is enough, and to go on with its other tools", () => {
  assert.equal(TOOL_ANSWERS.alreadyLeft(NODE, NODE.tasks[0]), "You have already left this, and once is enough: the user will read it with your answer. Use your other tools now to go on with your current task: One.");
  assert.equal(TOOL_ANSWERS.alreadyLeft({ ...NODE, parent: "root" }, null), "You have already left this, and once is enough: whoever launched you will read it with your answer. Use your other tools now to go on with the work you were given.");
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
  assert.equal(leftText(NODE, { reviewed: false }), "(This answer was not reviewed: the planner failed.)");
});

test("tasks that went back are told to the parent as work for fresh agents, apart from what the agent left, and to the planner as gone", () => {
  const tree = treeOf({ op: "open", name: "coder-1", parent: "root" }, TASKS, { op: "leave", text: "a key" }, { op: "return", tasks: [{ id: 2, title: "Two", text: "Two. In two.txt." }] });
  const { a } = tree.agents;
  assert.equal(leftText(a), "Waiting for you:\n- a key\n\nThis was more work than one agent takes. coder-1 did what its answer says; each of these is still to do, and is for a fresh agent:\n- Two. In two.txt.");
  assert.match(reviewText({ tree, node: a, calls: 0, now: 0, happened: "x", requestChars: 10 }).after, /Left for whoever gave it the work:\n- a key\nWent back to whoever launched it, for fresh agents\. Not this agent's work any more, and not missing from its answer:\n- Two\n/);
  assert.match(splitText(a, { why: "Long.", parts: ["One"] }), /a fresh subagent for each part\.\n- One\n- Two\. In two\.txt\.\nWaiting for you:\n- a key\n<\/task>$/);
});

const compactedTimes = (times, ...ops) => treeOf({ op: "open", name: "coder-1", parent: "root" }, { op: "request", text: "Go." }, ...ops, ...Array.from({ length: times }, () => ({ op: "compacted" })));

test("a warned agent reads how often its context was compacted and that it may give the work back", () => {
  assert.equal(compactedText(compactedTimes(1).agents.a), "Your context has been compacted once: this work is very big for one agent, and it is taking too long. Consider whether you can finish it. If you cannot, give it back to whoever launched you: answer now with what you have done, ask for the rest to be split, and leave what is left with leave_pending.");
  assert.match(compactedText(compactedTimes(2).agents.a), /^Your context has been compacted twice: /);
});

test("a planner reads how often its agent's context was compacted, and at how many the work goes back", () => {
  const read = (times, returnsAt) => {
    const tree = compactedTimes(times);
    return reviewText({ tree, node: tree.agents.a, calls: 0, now: 0, happened: "x", requestChars: 10, returnsAt }).after;
  };
  assert.match(read(2, 3), /\nIts context has been compacted twice, which shows very big work\. At 3 compactions it is stopped, and its work goes back to whoever launched it, to be split\.\n/);
  for (const text of [read(0, 3), read(2, null), read(3, 3)]) assert.doesNotMatch(text, /compacted/);
  assert.match(deliveryHappened({ open: 1, worked: true, acted: true, again: 1, warned: true }), /let it through: what is open is given as not finished\.$/);
  const offered = (input) => toolsOf("compaction", input).map((tool) => tool.name);
  assert.deepEqual([offered({ child: true }), offered({ child: true, counted: false }), offered({ child: false })], [["orient", "split_work"], ["orient"], ["orient"]]);
});

test("the parent of an agent stopped for its compactions reads why, what was finished, and what is left", () => {
  const node = compactedTimes(3, TASKS, { op: "mark", task: 1, status: "done", outcome: "made" }).agents.a;
  assert.equal(splitText(node, { parts: ["North", "South"], done: "- One is in one.txt.\n2. Half of two is in two.txt.\n", compacted: true }), [
    '<task id="coder-1" state="stopped">',
    "This work was too much for one subagent: its context was compacted 3 times and it could not finish, so it was stopped.",
    "Finished before that:",
    "- One is in one.txt.",
    "- Half of two is in two.txt.",
    "Launch what is left again, split: a fresh subagent for each part.",
    "- North",
    "- South",
    "</task>",
  ].join("\n"));
  assert.match(splitText(node, { parts: ["Two"], compacted: true }), /\nWhat is left is still one piece\. Launch it again divided into smaller ones, a fresh subagent for each:\n- Two\n<\/task>$/);
  assert.match(splitText(node, { parts: ["Two"], compacted: true }), /\nFinished before that:\n- One \(made\)\n/, "the plan's, when the planner says nothing");
});

test("what is left that no planner divided says where it is from, that it may be out of date, and that it is to be divided", () => {
  const node = compactedTimes(3, TASKS).agents.a;
  const text = (undivided, parts) => splitText(node, { parts, undivided, compacted: true });
  assert.match(text("plan", ["One", "Two"]), /\nWhat is left was not divided\. This is its plan as it was last written, which may be out of date: some of it may be done already\. Launch what is really left again divided into small pieces, a fresh subagent for each:\n- One\n- Two\n<\/task>$/);
  assert.match(text("request", ["Go."]), /This is what it was asked, which may be out of date: [^\n]*:\n- Go\.\n<\/task>$/);
});

test("a planner that gives work back is told that the plan is older than the chat, and what a part has to say alone", () => {
  const job = systemText("return", { name: "coder-1", parent: "the lead", tools: [], place: "" });
  assert.match(job, /The plan, when there is one, was written at an earlier look, and the agent has worked since\./);
  assert.match(job, /What the chat shows done is done, whatever the plan says of it\./);
  assert.match(job, /A part is all that a fresh agent knows of this work\./);
  assert.deepEqual(TOOLS.split_work.properties.parts, TOOLS.give_back.properties.parts);
  assert.deepEqual(TOOLS.split_work.properties.done, TOOLS.give_back.properties.done);
});

test("a review's line says why it ran, what it decided, what it read, and what it cost", () => {
  const line = reviewLine({
    name: "lead", number: 3, why: "minutes", decided: [{ ok: false, tool: "set_goal", args: {} }, { ok: true, tool: "mark_task", args: { task: 1, status: "done", outcome: "made" } }],
    shown: { messages: 5, dropped: 2, tokens: 900, window: 100_000 }, usage: { input: 1000, output: 20 }, requests: 1, ms: 1234, error: null,
  });
  assert.equal(line, "Planner of lead, review 3 (its time was due): task 1 done: made. Read 5 messages (2 older left out), about 900 of 100000 tokens; 1 request, 1000 in, 20 out, 1.2 s.");
});
