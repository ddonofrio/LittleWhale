// The gate every final answer passes: what goes through at once, what a rule sends back, what the planner judges, and
// that it never keeps an agent that has stopped, was stopped, or can only answer.
import assert from "node:assert/strict";
import { covers, fail, hang, harness, systemText, test } from "../../../testing/index.mjs";
import { call, calls, done, goOn, isPlanner, lastText, letThrough, ownRequests, plan, plannerRequests, records, reviewIn, say, supervise, task, toolNames, toolResults, work } from "./scripts.mjs";

const back = (message) => call("send_back", { message });

test("an answer given with open tasks is refused by rule, then judged by the planner, and the work goes on to the end", async (t) => {
  covers(t, "smart-planner#early-answer-held", "smart-planner.answersRefusedByRule:typical");
  const h = await supervise(t, {
    lead: [work(), done("made"), say("Everything is done!"), say("It really is done."), work("two"), done("made"), done("made"), say("All three are made.")],
    planner: [plan(["One", "Two", "Three"]), back("Two and three are not made yet."), letThrough()],
  });
  const answer = await h.send("Make three things.");
  assert.equal(answer.text, "All three are made.");
  const own = ownRequests(h);
  assert.equal(lastText(own[3]), 'Not yet: 2 of your 3 tasks are open.\nYour current task (task 2 of 3): Two. Do two and see that it works.\nWhen its result is there, call task_done.\nIf it should be dropped or changed, ask with task_cancel_request or task_change_request. If it cannot go on without the user, use leave_pending and go on with the next one.\nWhat you just wrote did not reach the user: when the work is done, write your answer again, whole.');
  assert.match(lastText(own[4]), /^Your planner read your answer\. It is not finished: Two and three are not made yet\.\nYour current task \(task 2 of 3\): Two\./);
  assert.equal(plannerRequests(h).length, 3, "the first refusal asked no model");
  const review = plannerRequests(h)[1];
  assert.deepEqual(toolNames(review), ["mark_task", "add_tasks", "let_through", "send_back"]);
  assert.match(reviewIn(review), /The agent wants to deliver with 2 tasks open\. It is its try number 2 since a task last ended\.$/);
  assert.deepEqual(records(h, "held").map((record) => record.by), ["rule", "planner"]);
});

test("with no refusal by rule, the planner judges the first early answer", async (t) => {
  covers(t, "smart-planner.answersRefusedByRule:min");
  const h = await supervise(t, { options: { answersRefusedByRule: 0 }, lead: [work(), say("Done!"), done("made"), say("Made.")], planner: [plan(["One"]), back("It is not made."), letThrough()] });
  assert.equal((await h.send("Make it.")).text, "Made.");
  assert.deepEqual(records(h, "held").map((record) => record.by), ["planner"]);
});

test("a question asked instead of working is sent back, and reaches the user with the final answer", async (t) => {
  covers(t, "smart-planner#question-sent-back");
  const h = await supervise(t, {
    lead: [say("Which colour do you want?"), work(), call("leave_pending", { item: "Is blue right? I chose it.", blocks_task: false }), say("One is made. Shall I go on with two?"), done("made"), done("made"), say("Both are made, in blue.")],
    planner: [calls([{ name: "set_goal", args: { goal: "Two things stand." } }, { name: "write_tasks", args: { finished: [], tasks: [task("One"), task("Two")] } }, { name: "send_back", args: { message: "Choose the colour yourself, and start." } }]), back("Yes: two is yours to make."), letThrough()],
    options: { answersRefusedByRule: 0 },
  });
  assert.equal((await h.send("Make two things.")).text, "Both are made, in blue.\n\nWaiting for you:\n- Is blue right? I chose it.");
  const [first] = plannerRequests(h);
  assert.match(reviewIn(first), /The agent wrote an answer without calling any tool, before it did any work\.$/);
  assert.match(lastText(ownRequests(h)[1]), /^Your planner read your answer\. It is not finished: Choose the colour yourself, and start\.\nYour current task \(task 1 of 2\): One\.[^\n]*\n[^\n]*\nWhat you just wrote did not reach the user: when the work is done, write your answer again, whole\.$/);
});

test("a greeting that asks something is let through and leaves no trace of work, also when its planner fails", async (t) => {
  for (const planner of [[letThrough()], [fail(400, { message: "away" })]]) {
    const h = await supervise(t, { options: { plannerRetries: 0 }, lead: [say("Hello! What shall we make?")], planner });
    assert.equal((await h.send("Hi.")).text, "Hello! What shall we make?");
    assert.equal(records(h, "delivery").length, 0);
  }
});

test("a planner that lets an answer through with open tasks settles them first", async (t) => {
  covers(t, "smart-planner#open-tasks-settled");
  const h = await supervise(t, {
    options: { answersRefusedByRule: 0 },
    lead: [work(), say("Both are made.")],
    planner: [plan(["One", "Two"]), letThrough(), calls([{ name: "mark_task", args: { task: 1, status: "done", outcome: "made" } }, { name: "mark_task", args: { task: 2, status: "blocked", outcome: "the shop is closed" } }, { name: "let_through", args: {} }])],
  });
  assert.equal((await h.send("Make two.")).text, "Both are made.\n\nNot finished:\n- Two: the shop is closed");
  assert.match(toolResults(plannerRequests(h)[2]).at(-1).text, /^Still open: 1\. One; 2\. Two\. Set each with mark_task/);
});

test("a planner that insists gives the open tasks as not finished", async (t) => {
  const h = await supervise(t, { options: { answersRefusedByRule: 0 }, lead: [work(), say("Enough.")], planner: [plan(["One"]), letThrough(), letThrough()] });
  assert.equal((await h.send("Make it.")).text, "Enough.\n\nNot finished:\n- One");
});

test("an agent that only talks answers without a review", async (t) => {
  covers(t, "smart-planner#talk-passes");
  const h = await supervise(t, { lead: [say("Hello!")] });
  assert.equal((await h.send("Hi.")).text, "Hello!");
  assert.equal(plannerRequests(h).length, 0);
});

test("with tasks open, an answer to the user's question reaches the user, and the tasks stay open", async (t) => {
  covers(t, "smart-planner#question-answered", "smart-planner#stop-is-a-stop");
  const h = await supervise(t, {
    lead: [work(), hang(), say("I made one of two."), work("two"), done("made"), done("made"), say("Both are made.")],
    planner: [plan(["One", "Two"]), letThrough(), goOn(), letThrough()],
  });
  const first = h.send("Make two.");
  await h.requested(3);
  await h.node.stop();
  assert.equal((await first).reason, "stopped", "the user's stop is not held");
  assert.equal(records(h, "held").length, 0);
  assert.equal((await h.send("How far are you?")).text, "I made one of two.");
  assert.match(reviewIn(plannerRequests(h)[1]), /The agent wrote an answer without calling any tool, with 2 tasks open\.$/);
  assert.equal((await h.send("Go on.")).text, "Both are made.");
});

test("the user's stop ends a turn while its planner is at work", async (t) => {
  covers(t, "smart-planner#stop-is-a-stop");
  const h = await supervise(t, { lead: [work(), say("Hello.")], planner: [hang()] });
  const sent = h.send("Make it.");
  await h.requested(2);
  await h.node.stop();
  assert.equal((await sent).reason, "stopped");
  assert.equal((await h.send("Hi.")).text, "Hello.", "and the agent answers the next message");
});

test("an answer given again and again with nothing done between goes through, its open tasks named", async (t) => {
  covers(t, "smart-planner.answersWithoutWork:typical");
  const h = await supervise(t, { lead: [work(), say("Done."), say("Done."), say("Done."), say("Done.")], planner: [plan(["One"]), back("Make it."), back("Make it.")] });
  assert.equal((await h.send("Make it.")).text, "Done.\n\nNot finished:\n- One");
  assert.deepEqual([records(h, "held").length, records(h, "delivery")[0].how], [3, "stuck"]);
  assert.ok(h.eventsOf("notice").some((event) => /answered again and again without working/.test(event.text)));
});

test("with one answer allowed in a row, the second goes through", async (t) => {
  covers(t, "smart-planner.answersWithoutWork:min");
  const h = await supervise(t, { options: { answersWithoutWork: 1 }, lead: [work(), say("Done."), say("Done.")], planner: [plan(["One"])] });
  assert.equal((await h.send("Make it.")).text, "Done.\n\nNot finished:\n- One");
});

test("a planner that fails stops nothing: the work goes on, requests are answered, and the answer is marked", async (t) => {
  covers(t, "smart-planner#planner-away");
  const away = fail(400, { message: "no such model" });
  const h = await supervise(t, {
    options: { plannerRetries: 0 },
    lead: [work(), work("b"), call("task_cancel_request", { reason: "x" }), done("made"), say("Made.")],
    planner: [away, plan(["One"]), away, away],
  });
  const answer = await h.send("Make it.");
  assert.deepEqual([answer.reason, answer.text], ["completed", "Made.\n\n(This answer was not reviewed: the planner failed.)"]);
  assert.match(toolResults(ownRequests(h)[3]).at(-1).text, /^Your planner could not decide on it, so your task stays as it is\. Go on with it\.\nYour current task/);
  const reviews = records(h, "review");
  assert.deepEqual(reviews.map((record) => Boolean(record.error)), [true, false, true, true]);
  assert.match(reviews[0].text, /failed: .*no such model/);
  assert.ok(h.eventsOf("notice").some((event) => /The planner of lead failed at review 1/.test(event.text)));
});

test("with a planner that fails, an answer given with open tasks is still held, and an agent that only repeats it is let go", async (t) => {
  covers(t, "smart-planner#planner-away");
  const away = fail(400, { message: "away" });
  const h = await supervise(t, { options: { plannerRetries: 0 }, lead: [work(), say("Done."), say("Done."), done("made"), say("Made.")], planner: [plan(["One"]), away, letThrough()] });
  assert.equal((await h.send("Make it.")).text, "Made.");
  assert.deepEqual(records(h, "held").map((record) => record.by), ["rule", "rule"]);
  const stuck = await supervise(t, { options: { plannerRetries: 0 }, lead: [work(), say("Done."), say("Done."), say("Done."), say("Done.")], planner: [plan(["One"]), away, away, away] });
  assert.equal((await stuck.send("Make it.")).text, "Done.\n\nNot finished:\n- One");
});

test("an answer that points to an earlier message is sent back to be written whole", async (t) => {
  covers(t, "smart-planner#answer-arrives-whole");
  const h = await supervise(t, { lead: [work(), done("found"), say("Reported above."), say("It is in a.txt.")], planner: [plan(["Find it"]), back("Write the place itself in your answer."), letThrough()] });
  assert.equal((await h.send("Where is it?")).text, "It is in a.txt.");
  assert.match(systemText(plannerRequests(h)[1]), /The user reads that message and nothing before it\. When it points to another place/);
  assert.match(lastText(ownRequests(h)[3]), /^Your planner read your answer\. It is not finished: Write the place itself in your answer\.\nWhat you just wrote did not reach the user: when the work is done, write your answer again, whole\.$/);
});

test("an answer that reports what the agent's tools could not show is sent back, and what it could not see is left", async (t) => {
  covers(t, "smart-planner#knows-the-tools");
  const h = await supervise(t, {
    lead: [work(), done("drawn"), say("The picture is drawn, and it looks right."), call("leave_pending", { item: "Look at the picture: I cannot see it.", blocks_task: false }), say("The picture is drawn. I could not look at it.")],
    planner: [plan(["Draw it"]), back("None of your tools shows a picture. Say that you could not look at it, and leave that with leave_pending."), letThrough()],
  });
  assert.equal((await h.send("Draw it.")).text, "The picture is drawn. I could not look at it.\n\nWaiting for you:\n- Look at the picture: I cannot see it.");
  const review = plannerRequests(h)[1];
  assert.match(systemText(review), /it can only have seen or done what its tools allow, or what an agent it launched told it/);
  assert.match(systemText(review), /It reports something its tools could not have shown it: call send_back\./);
  assert.match(systemText(review), /\n\n# Its tools\n\n- write: [^\n]+\n\n# Your job now: /);
});

test("a planner that decides nothing is told how to answer as often as the option says, then the answer goes unreviewed", async (t) => {
  covers(t, "smart-planner.plannerRetries:typical");
  const h = await supervise(t, { options: { answersRefusedByRule: 0, plannerRetries: 1 }, lead: [work(), say("Made.")], planner: [say("Looks fine."), say("Still fine."), say("It may go."), say("Yes.")] });
  assert.match((await h.send("Make it.")).text, /^Made\.\n\n\(This answer was not reviewed/);
  assert.match(lastText(plannerRequests(h)[3]), /^Only your tools have an effect\. Answer by calling them: set_goal, write_tasks, let_through, send_back\.$/);
  assert.equal(records(h, "review")[1].said, "It may go.\nYes.");
});

test("a reply the output limit cut is not the answer: the agent goes on, and what it ends with counts as whole", async (t) => {
  covers(t, "smart-planner#cut-answer-goes-on");
  const h = await supervise(t, { lead: [work(), say("I will now wri", { finish: "length" }), done("made"), say("Made.")], planner: [plan(["One"]), letThrough()] });
  const answer = await h.send("Make it.");
  assert.deepEqual([answer.reason, answer.text], ["completed", "Made."]);
  assert.match(lastText(ownRequests(h)[2]), /^Your last reply was cut off before its end\. Go on in smaller steps\.\nYour current task \(task 1 of 1\): One\./);
});

test("without a planner, an agent has no task tools and answers as it is", async (t) => {
  covers(t, "smart-planner.smartPlanner:off", "smart-planner.smartPlanner:per-agent");
  const h = await harness(t, { features: ["agent-definition", "smart-planner"], agents: [{ tools: ["write"] }], script: [work(), say("Done.")] });
  assert.equal((await h.send("Go.")).text, "Done.");
  assert.deepEqual(toolNames(h.requests()[0]), ["write"]);
  assert.ok(!h.requests().some(isPlanner));
});
