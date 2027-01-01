// An agent and its planner through a whole job: the plan written as the work starts, the tasks told one at a time,
// and the agent's own tools for ending, dropping, changing, and leaving a task.
import assert from "node:assert/strict";
import { covers, systemText, test } from "../../../testing/index.mjs";
import { call, done, goOn, isPlanner, lastText, letThrough, onClock, ownRequests, plan, plannerRequests, records, reviewIn, say, supervise, toolNames, toolResults, work } from "./scripts.mjs";

const SIX = ["One", "Two", "Three", "Four", "Five", "Six"];

test("an agent with six tasks is told them one at a time, and delivers when none is left", async (t) => {
  covers(t, "smart-planner.smartPlanner:on", "smart-planner#task-by-task", "smart-planner#nothing-planned-first", "smart-planner#recorded", "tool.task_done:valid");
  const h = await supervise(t, { lead: [work("first"), ...SIX.map((title) => done(`${title} is made`)), say("All six are made.")], planner: [plan(SIX), letThrough()] });
  const answer = await h.send("Make six things.");
  assert.deepEqual([answer.reason, answer.text], ["completed", "All six are made."]);

  assert.equal(isPlanner(h.requests()[0]), false, "the agent starts before its planner is called");
  assert.deepEqual(toolNames(h.requests()[0]).sort(), ["leave_pending", "task_cancel_request", "task_change_request", "task_done", "write"]);
  assert.match(lastText(ownRequests(h)[1]), /^Your current task \(task 1 of 6\): One\. Do one and see that it works\.\nWhen its result is there, call task_done\.$/);
  const told = toolResults(ownRequests(h).at(-1)).slice(1).map((result) => result.text);
  for (const [index, title] of SIX.slice(1).entries()) assert.match(told[index], new RegExp(`^Done: ${SIX[index]}\\.\\nYour current task \\(task ${index + 2} of 6\\): ${title}\\.`));
  assert.equal(told[5], "Done: Six.\nNo task is left. Your next message is your answer to the user, and the only one they read. Write it whole: what you did, and everything they need of what came out of it, also what you wrote before.");
  for (const text of told) assert.equal(text.match(/\(task \d of 6\)/g)?.length ?? 0, text === told[5] ? 0 : 1, "one task at a time, never the plan");

  const [first, delivery, ...more] = plannerRequests(h);
  assert.deepEqual(more, [], "two planner calls for the whole job: the plan, and the delivery");
  assert.match(reviewIn(first), /# What it was asked\n\nMake six things\./);
  assert.match(reviewIn(first), /agent called write: .*first\.txt/);
  assert.match(reviewIn(delivery), /agent: All six are made\./);
  assert.match(reviewIn(delivery), /6\. \[done\] Six -> Six is made/);

  assert.deepEqual(records(h, "task").map((record) => [record.task, record.status]), SIX.map((_title, index) => [index + 1, "done"]));
  assert.match(records(h, "task")[0].text, /^lead: task 1 done, "One": One is made \(0 calls\)\. Now on task 2, "Two"\.$/);
  assert.deepEqual([...new Set(records(h).filter((record) => !record.text).map((record) => record.kind))].sort(), ["plan", "reviewing"], "the lines of the log are all that hold a text");
  const reviews = records(h, "review");
  assert.deepEqual(reviews.map((record) => [record.review, record.why, record.error]), [["step", "start", null], ["delivery", "delivery", null]]);
  assert.match(reviews[0].text, /^Planner of lead, review 1 \(the work has grown long enough to plan\): goal: The work is done\. \| wrote 6 tasks: One; Two; Three; Four; Five; Six \| looks again when it is due\. Read 3 messages, about \d+ of \d+ tokens; 1 request, \d+ in, \d+ out, [\d.]+ s\.$/);
  assert.equal(reviews[1].overhead.reviews, 2);
  assert.deepEqual(records(h, "delivery").map((record) => record.how), ["reviewed"]);
  assert.deepEqual(h.sessionEvents().findLast((event) => event.type === "todo/write").data.todos.map((todo) => todo.status), SIX.map(() => "completed"), "the trace's plan shows it");
});

test("a task the planner agrees to drop is dropped, and the agent reads its next one", async (t) => {
  covers(t, "smart-planner#cancel-accepted", "tool.task_cancel_request:valid");
  const h = await supervise(t, {
    lead: [work(), call("task_cancel_request", { reason: "One was there already." }), done("made"), say("Two is made.")],
    planner: [plan(["One", "Two"]), call("accept", {}), letThrough()],
  });
  assert.equal((await h.send("Make two things.")).text, "Two is made.");
  const review = plannerRequests(h)[1];
  assert.deepEqual(toolNames(review), ["accept", "refuse"]);
  assert.match(reviewIn(review), /# What happened\n\nThe agent asks to drop its current task\. Its reason: One was there already\.$/);
  assert.match(toolResults(ownRequests(h)[2]).at(-1).text, /^Dropped: One\.\nYour current task \(task 2 of 2\): Two\./);
  assert.deepEqual(records(h, "task").map((record) => record.status), ["cancelled", "done"]);
});

test("a task the planner does not agree to drop stands, and the agent reads why", async (t) => {
  covers(t, "smart-planner#cancel-refused");
  const h = await supervise(t, {
    lead: [work(), call("task_cancel_request", { reason: "I would rather finish." }), done("made"), say("Made.")],
    planner: [plan(["One"]), call("refuse", { why: "It is what you were asked for. Write the file first." }), letThrough()],
  });
  await h.send("Make a thing.");
  assert.equal(toolResults(ownRequests(h)[2]).at(-1).text, "Your planner keeps this task: It is what you were asked for. Write the file first.\nYour current task (task 1 of 1): One. Do one and see that it works.\nWhen its result is there, call task_done.");
  assert.deepEqual(records(h, "task").map((record) => record.status), ["done"]);
});

test("a task the planner agrees to change reads as the planner wrote it", async (t) => {
  covers(t, "smart-planner#change-accepted", "tool.task_change_request:valid");
  const h = await supervise(t, {
    lead: [work(), call("task_change_request", { change: "Make a blue one", reason: "The red one is there." }), done("made"), say("Made.")],
    planner: [plan(["Make a red one"]), call("accept_change", { title: "Make a blue one", detail: "Beside the red one." }), letThrough()],
  });
  await h.send("Make a thing.");
  assert.match(reviewIn(plannerRequests(h)[1]), /The agent asks to change its current task to: Make a blue one\nIts reason: The red one is there\.$/);
  assert.equal(toolResults(ownRequests(h)[2]).at(-1).text, "Your planner changed your task.\nYour current task (task 1 of 1): Make a blue one. Beside the red one.\nWhen its result is there, call task_done.");
  assert.match(records(h, "task")[0].text, /"Make a blue one": made/);
});

test("what the lead leaves reaches the user after its answer, and a task it blocks makes room for the next", async (t) => {
  covers(t, "smart-planner#pending-to-user", "tool.leave_pending:valid");
  const h = await supervise(t, {
    lead: [work(), call("leave_pending", { item: "Which colour do you want?", blocks_task: false }), call("leave_pending", { item: "I need the key of the shop.", blocks_task: true }), done("made"), say("Two is made.")],
    planner: [plan(["One", "Two"]), letThrough()],
  });
  const answer = await h.send("Make two things.");
  assert.equal(answer.text, "Two is made.\n\nWaiting for you:\n- Which colour do you want?\n- I need the key of the shop.\n\nNot finished:\n- One");
  assert.equal(answer.reason, "completed");
  const [, noted, left] = toolResults(ownRequests(h).at(-1)).map((result) => result.text);
  assert.equal(noted, "Noted; the user will read it with your answer. Go on with your current task: One.");
  assert.match(left, /^Left: One\.\nYour current task \(task 2 of 2\): Two\./);
  assert.match(reviewIn(plannerRequests(h)[1]), /1\. \[blocked\] One -> I need the key of the shop\.[\s\S]*Left for whoever gave it the work:\n- Which colour do you want\?/);
});

test("what an agent leaves again is kept once, and it is told to go on with its other tools; a task it blocks still ends", async (t) => {
  covers(t, "smart-planner#left-once", "tool.leave_pending:repeated");
  const leave = (item, blocks) => call("leave_pending", { item, blocks_task: blocks });
  const h = await supervise(t, {
    lead: [leave("Which colour?", false), leave("which  colour?", false), work(), leave("Which colour?", false), leave("WHICH COLOUR?", true), done("made"), say("Two is made.")],
    planner: [plan(["One", "Two"]), letThrough()],
  });
  assert.equal((await h.send("Make two things.")).text, "Two is made.\n\nWaiting for you:\n- Which colour?\n\nNot finished:\n- One");
  const told = toolResults(ownRequests(h).at(-1)).map((result) => result.text);
  const again = "You have already left this, and once is enough: the user will read it with your answer. Use your other tools now to go on with";
  assert.match(told[0], /^Noted; /);
  assert.equal(told[1], `${again} the work you were given.`);
  assert.equal(told[3], `${again} your current task: One.`);
  assert.match(told[4], /^Left: One\.\nYour current task \(task 2 of 2\): Two\./);
  assert.equal(records(h, "left").length, 1);
  assert.equal(records(h, "plan").filter((record) => record.change.op === "leave").length, 1);
});

test("before there is a task, the task tools say to go on with the work", async (t) => {
  covers(t, "tool.task_done:no-task", "tool.task_cancel_request:no-task", "tool.task_change_request:no-task", "tool.leave_pending:no-task");
  const ask = "There is no task list yet: how you do the work you were given is yours to decide. Go on with it.";
  const h = await supervise(t, {
    options: { plannerStartsAfterMinutes: 5 },
    lead: [done("x"), call("task_cancel_request", { reason: "x" }), call("task_change_request", { change: "x", reason: "y" }), call("leave_pending", { item: "a key", blocks_task: true }), say("Done.")],
  });
  assert.equal((await h.send("Go.")).text, "Done.\n\nWaiting for you:\n- a key");
  assert.deepEqual(toolResults(ownRequests(h).at(-1)).map((result) => result.text), ["There is no task list yet, so there is nothing to report. Go on with the work you were given, and when it is done, write your answer to the user.", ask, ask, "Noted; the user will read it with your answer. Go on with the rest."]);
  assert.equal(plannerRequests(h).length, 1, "the planner reads the answer to the user, and nothing before it");
});

test("a task tool called without its arguments says which is missing", async (t) => {
  covers(t, "tool.task_done:invalid-arguments", "tool.task_cancel_request:invalid-arguments", "tool.task_change_request:invalid-arguments", "tool.leave_pending:invalid-arguments");
  const h = await supervise(t, { lead: [call("task_done", {}), call("task_cancel_request", {}), call("task_change_request", { change: "x" }), call("leave_pending", { item: "x" }), say("Done.")] });
  await h.send("Go.");
  const results = toolResults(ownRequests(h).at(-1)).map((result) => result.text);
  for (const [index, missing] of ["outcome", "reason", "reason", "blocks_task"].entries()) assert.match(results[index], new RegExp(missing));
});

test("no permission mode asks the user about a task tool", async (t) => {
  covers(t, "smart-planner#never-asks");
  for (const permissionMode of ["read-only", "ask", "auto"]) {
    const h = await supervise(
      t,
      {
        lead: [call("read", { file_path: "a.txt" }), call("leave_pending", { item: "a key", blocks_task: false }), call("task_change_request", { change: "x", reason: "y" }), call("task_cancel_request", { reason: "x" }), done("read"), say("Read.")],
        planner: [plan(["One", "Two"]), call("refuse", { why: "No." }), call("accept", {}), letThrough()],
      },
      { features: ["permission-modes", "permission-rules", "risk-classifier", "approval-flow"], agents: [{ tools: ["read"] }], files: { "a.txt": "a" }, options: { "permission-modes": { permissionMode } }, client: { approvals: true }, answer: () => ({ choice: "once" }) },
    );
    assert.match((await h.send("Read it.")).text, /^Read\./);
    assert.deepEqual(h.eventsOf("interaction").map((event) => event.tool).filter((tool) => tool !== "read"), [], permissionMode);
  }
});

test("an agent whose findings were put in an outcome is told to answer with them, and its answer arrives whole", async (t) => {
  covers(t, "smart-planner#outcome-is-a-line", "smart-planner#answer-arrives-whole");
  const findings = `The five places:\n${Array.from({ length: 60 }, (_, index) => `- place ${index}`).join("\n")}`;
  const h = await supervise(t, { lead: [work(), done(findings), say(findings)], planner: [plan(["Find the places"]), letThrough()] });
  assert.equal((await h.send("Find five places.")).text, findings);
  const told = toolResults(ownRequests(h).at(-1)).at(-1).text;
  assert.match(told, /^Only a line of that outcome is kept, and the user will not see it\. What you found belongs in your final answer\.\nDone: Find the places\.\nNo task is left\. Your next message is your answer to the user, and the only one they read\./);
  const [task] = records(h, "plan").filter((record) => record.change.op === "mark");
  assert.ok(task.change.outcome.length <= 241 && !task.change.outcome.includes("\n"));
});

test("each review says what its agent's tools do and what the agent is told about where it works, the same each time", async (t) => {
  covers(t, "smart-planner#knows-the-tools");
  const { mount, at } = await onClock(t);
  const h = await supervise(t, { lead: [work(), at("10:10", work("b")), done("made"), say("Made.")], planner: [plan(["One"]), goOn(), letThrough()] }, { mount, features: ["environment-context"], agents: [{ tools: ["write", "read"] }] });
  await h.send("Make it.");
  const [first, second, delivery] = plannerRequests(h).map(systemText);
  assert.match(first, /\n\n# Its tools\n\n(- (read|write): [^\n]+\n){2}\n# Where it works, as the agent is told\n\n/);
  assert.match(first, /\n- write: Create or fully replace a UTF-8 text file\.\n/);
  assert.doesNotMatch(first, /- (task_|leave_pending)/, "its task tools aside");
  assert.ok(first.includes(`Environment folder: ${JSON.stringify(h.folder)}. Read and write files only inside it.`));
  assert.equal(second, first, "so that the provider's cache holds it");
  assert.equal(delivery.split("\n\n# Your job now: ")[0], first.split("\n\n# Your job now: ")[0]);
});

test("the planner of an agent that launches others reads whom it may launch and what each does", async (t) => {
  covers(t, "smart-planner#knows-the-tools");
  const h = await supervise(t, { lead: [work(), say("Made.")] }, {
    features: ["subagents", "agent-messaging"],
    agents: [{ tools: ["write", "subagent"] }, { id: "scout", tools: ["write"], toolDescription: "Scout. Answers one question." }],
    swarm: { subagents: { enabled: true, agentIds: ["scout"], parallel: 1, serial: null, stopOthers: false } },
  });
  await h.send("Make it.");
  assert.match(systemText(plannerRequests(h)[0]), /\n- subagent: Launch another agent [^\n]+\n  - scout: Scout\. Answers one question\.\n/);
});
