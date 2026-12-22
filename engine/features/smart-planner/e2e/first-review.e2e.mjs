// When an agent's planner starts: once the agent has worked the minutes, or made more tool calls than the options say, on
// what it was asked. Before that the agent works as one without a planner, and its answer goes as it is to the agent
// that launched it; one that goes to the user is judged whenever it comes. The options are at their starting values, 5
// and 20, but where a test says otherwise, on a clock the tests move.
import assert from "node:assert/strict";
import { covers, fail, hang, test } from "../../../testing/index.mjs";
import { contextOptions, CORE, recordsOf, smallAgent } from "../../compaction-strategy/e2e/helpers.mjs";
import { call, calls, done, goOn, isPlanner, jobOf, lastText, onClock, ownRequests, plan, plannerRequests, records, reviewIn, say, supervise, systemText, task, toolNames, toolResults, work } from "./scripts.mjs";

const FIVE = { plannerStartsAfterMinutes: 5 };
/** The order of an agent's requests, its own as A and its planner's as P. */
const order = (h, id = "lead") => h.requests(id).map((request) => (isPlanner(request) ? "P" : "A")).join("");
const steps = (count) => Array.from({ length: count }, (_, index) => work(`f${index}`));

const TEAM = { features: ["subagents", "agent-messaging"], agents: [{ tools: ["write", "subagent"] }, { id: "scout", tools: ["write"] }], swarm: { subagents: { enabled: true, agentIds: ["scout"], parallel: 1, serial: null, stopOthers: false } } };
const launch = call("subagent", { description: "x", agent: "scout", prompt: "Where is it?" });

test("a launched agent that ends in under five minutes and with no more than twenty calls makes no planner request, and its answer goes as it is", async (t) => {
  covers(t, "smart-planner#short-work-unplanned", "smart-planner.plannerStartsAfterMinutes:typical", "smart-planner.plannerStartsAfterCalls:typical");
  const { mount, at } = await onClock(t);
  const h = await supervise(t, { options: FIVE, lead: [launch, ...steps(12), at("10:04", work("last")), say("Found.")], others: { scout: [...steps(20), done("found"), say("In a.txt.")] } }, { ...TEAM, mount });
  assert.equal((await h.send("Find it.")).text, "Found.");
  assert.equal(order(h, "scout").includes("P"), false);
  assert.deepEqual(plannerRequests(h).map(jobOf), ["may the agent deliver?"], "the lead's only one is about its answer to the user");
  assert.match(toolResults(ownRequests(h)[1])[0].text, /In a\.txt\.\n<\/task_result>\n<\/task>$/, "untouched");
  assert.match(toolResults(ownRequests(h, "scout").at(-1)).at(-1).text, /^There is no task list yet, so there is nothing to report\. .* write your answer to whoever launched you\.$/);
  assert.deepEqual(records(h).filter((record) => ["told", "held", "task"].includes(record.kind)), []);
  assert.deepEqual(records(h, "delivery").map((record) => record.how), ["reviewed"]);
});

test("an answer after a long last step starts no planner of a launched agent", async (t) => {
  covers(t, "smart-planner#short-work-unplanned");
  const { mount, at } = await onClock(t);
  const h = await supervise(t, { options: FIVE, lead: [launch, say("Found.")], others: { scout: [work("n"), at("10:20", say("In a.txt."))] } }, { ...TEAM, mount });
  assert.equal((await h.send("Find it.")).text, "Found.");
  assert.equal(order(h, "scout"), "AA");
});

test("an agent that makes more than twenty calls gets its plan before the next step, however quick it was, and later calls start no review", async (t) => {
  covers(t, "smart-planner#starts-by-calls", "smart-planner.plannerStartsAfterCalls:typical");
  const { mount } = await onClock(t);
  const h = await supervise(t, { options: FIVE, lead: [launch, say("Found.")], others: { scout: [...steps(21), ...steps(40), done("found"), say("In a.txt.")] }, plannersOf: { scout: [plan(["Find it"])] } }, { ...TEAM, mount });
  await h.send("Find it.");
  assert.equal(order(h, "scout"), `${"A".repeat(21)}P${"A".repeat(42)}P`);
  assert.match(reviewIn(plannerRequests(h, "scout")[0]), /The agent has worked 0 minutes and made 21 tool calls on this without you,/);
});

test("either start can be turned off, and the calls take one and their largest", async (t) => {
  covers(t, "smart-planner.plannerStartsAfterMinutes:unlimited", "smart-planner.plannerStartsAfterCalls:unlimited", "smart-planner.plannerStartsAfterCalls:min", "smart-planner.plannerStartsAfterCalls:max");
  const starts = async (options, count, end = "10:00") => {
    const { mount, at } = await onClock(t);
    const h = await supervise(t, { options: { ...FIVE, ...options }, lead: [...steps(count - 1), at(end, work("last")), work("more"), say("Made.")], planner: [plan([])] }, { mount });
    await h.send("Make it.");
    return records(h, "review")[0].why;
  };
  assert.equal(await starts({ plannerStartsAfterMinutes: null }, 3, "20:00"), "delivery");
  assert.equal(await starts({ plannerStartsAfterMinutes: null }, 21), "start");
  assert.equal(await starts({ plannerStartsAfterCalls: null }, 30), "delivery");
  assert.equal(await starts({ plannerStartsAfterCalls: null }, 2, "10:05"), "start");
  assert.equal(await starts({ plannerStartsAfterCalls: 1 }, 2), "start");
  assert.equal(await starts({ plannerStartsAfterCalls: 10_000 }, 30), "delivery");
});

test("an early answer to the user with work left is sent back with a plan, and the next look is due by the minutes from there", async (t) => {
  covers(t, "smart-planner#user-answer-judged", "smart-planner#judging-starts");
  const { mount, at } = await onClock(t);
  const back = calls([
    { name: "set_goal", args: { goal: "Both files are there." } },
    { name: "write_tasks", args: { finished: [{ title: "Write a.txt", outcome: "there" }], tasks: [task("Write b.txt")] } },
    { name: "send_back", args: { message: "b.txt is missing." } },
  ]);
  const h = await supervise(t, { options: FIVE, lead: [work("a"), say("Done!"), at("10:06", work("b")), at("10:10", work("c")), done("b.txt is there"), say("Both are there.")], planner: [back] }, { mount });
  assert.equal((await h.send("Write a.txt and b.txt.")).text, "Both are there.");
  assert.equal(order(h), "AAPAAPAAP");
  const [first] = plannerRequests(h);
  assert.deepEqual(toolNames(first), ["set_goal", "write_tasks", "let_through", "send_back"]);
  assert.match(systemText(first), /It has no plan yet, and needs one only if work is left\./);
  assert.match(lastText(ownRequests(h)[2]), /^Your planner read your answer\. It is not finished: b\.txt is missing\.\nYour current task \(task 2 of 2\): Write b\.txt\./);
  assert.match(toolResults(ownRequests(h)[5]).at(-1).text, /^Done: Write b\.txt\./);
  assert.deepEqual(records(h, "review").map((record) => record.why), ["delivery", "minutes", "delivery"]);
});

test("a question to the user before any work is judged, and a greeting costs no planner request", async (t) => {
  covers(t, "smart-planner#user-answer-judged", "smart-planner#talk-passes");
  const asks = await supervise(t, { options: FIVE, lead: [say("Shall I start with a.txt?"), work("a"), say("Made.")], planner: [call("send_back", { message: "You decide. Start." })] });
  assert.equal((await asks.send("Write the files.")).text, "Made.");
  assert.equal(order(asks), "APAAP");
  const greets = await supervise(t, { options: FIVE, lead: [say("Hello!")] });
  assert.equal((await greets.send("Hi.")).text, "Hello!");
  assert.equal(order(greets), "A");
});

test("what an agent without a planner leaves reaches the one that launched it, and that one's planner sees it under the task it served", async (t) => {
  covers(t, "smart-planner#short-work-unplanned", "smart-planner#pending-to-parent");
  const { mount, at } = await onClock(t);
  const h = await supervise(t, {
    options: FIVE,
    lead: [at("10:05", work("a")), launch, done("found"), say("Found.")],
    planner: [plan(["Find it"], { minutes: 1 })],
    others: { scout: [work("n"), call("leave_pending", { item: "It is there twice.", blocks_task: true }), at("10:07", say("In a.txt."))] },
  }, { ...TEAM, mount });
  assert.equal((await h.send("Find it.")).text, "Found.");
  assert.equal(order(h, "scout"), "AAA", "its own time counts from its launch");
  assert.equal(toolResults(ownRequests(h, "scout")[2]).at(-1).text, "Noted; whoever launched you will read it with your answer. Go on with the rest.");
  assert.match(toolResults(ownRequests(h)[2]).at(-1).text, /In a\.txt\.\n<\/task_result>\n<\/task>\n\nscout-1 leaves this to you\.\n\nWaiting for you:\n- It is there twice\.$/);
  assert.match(reviewIn(plannerRequests(h)[1]), /1\. \[current, [^\]]*\] Find it[^\n]*\n   Launched for it: scout-1 delivered/);
});

test("what the lead leaves before it has a planner reaches the user after its answer", async (t) => {
  covers(t, "smart-planner#pending-to-user");
  const h = await supervise(t, { options: FIVE, lead: [work("a"), call("leave_pending", { item: "Which colour?", blocks_task: true }), say("Made.")] });
  assert.equal((await h.send("Make it.")).text, "Made.\n\nWaiting for you:\n- Which colour?");
  assert.equal(order(h), "AAAP");
});

test("an agent that goes on gets its plan after five minutes, with what it had finished as done", async (t) => {
  covers(t, "smart-planner#starts-by-time");
  const { mount, at } = await onClock(t);
  const h = await supervise(t, {
    options: FIVE,
    lead: [...steps(6), at("10:04", work("a")), at("10:05", work("b")), done("made"), say("Made.")],
    planner: [plan(["Two"], { finished: [{ title: "One", outcome: "a.txt is there" }] })],
  }, { mount });
  await h.send("Make both.");
  assert.equal(order(h), "AAAAAAAAPAAP");
  const [first, delivery] = plannerRequests(h);
  assert.match(reviewIn(first), /agent called write: .*a\.txt[\s\S]*Tasks: none yet[\s\S]*The agent has worked 5 minutes and made 8 tool calls on this without you, and there is no plan for it yet\. Write the goal, what it has finished, and the work left\.$/);
  assert.match(lastText(ownRequests(h)[8]), /^Your current task \(task 2 of 2\): Two\./);
  assert.match(reviewIn(delivery), /1\. \[done\] One -> a\.txt is there\n2\. \[done\] Two -> made/);
});

test("at 0 the planner is there from the start, and at its largest it does not start in a day's first hours", async (t) => {
  covers(t, "smart-planner.plannerStartsAfterMinutes:min", "smart-planner.plannerStartsAfterMinutes:max");
  for (const [plannerStartsAfterMinutes, planner, expected] of [[0, [plan(["One"])], "APAAP"], [1440, [], "AAAP"]]) {
    const { mount, at } = await onClock(t);
    const h = await supervise(t, { options: { plannerStartsAfterMinutes }, lead: [at("20:00", work("a")), done("made"), say("Made.")], planner }, { mount });
    await h.send("Make it.");
    assert.equal(order(h), expected);
  }
});

test("what the user asks after an answer has minutes of its own; what it asks before one does not", async (t) => {
  covers(t, "smart-planner#counts-each-work");
  const { mount, at } = await onClock(t);
  const h = await supervise(t, {
    options: FIVE,
    lead: [at("10:05", work("a")), done("made"), say("Made."), say("Hello."), at("10:09", work("b")), at("10:10", work("c")), done("made"), say("Made too.")],
    planner: [plan(["One"]), call("let_through", {}), plan(["Two"])],
  }, { mount });
  await h.send("Make it.");
  assert.equal(order(h), "APAAP");
  assert.equal((await h.send("Hi.")).text, "Hello.");
  await h.send("Make another.");
  assert.equal(order(h), "APAAPAAAPAAP");

  const clock = await onClock(t);
  const gate = Promise.withResolvers();
  const steered = await supervise(t, { options: FIVE, lead: [{ ...work("a"), until: () => gate.promise }, clock.at("10:05", work("b")), done("made"), say("Made.")], planner: [plan(["One"])] }, { mount: clock.mount });
  const sent = steered.send("Make it.");
  await steered.requested(1);
  await steered.node.steer("lead", "Make it blue.");
  await clock.set("10:03");
  gate.resolve();
  await sent;
  assert.equal(order(steered), "AAPAAP", "the message belongs to the work in hand, which is five minutes old");
});

test("the time between a stop and the next message is not work", async (t) => {
  covers(t, "smart-planner#counts-only-work");
  const { mount, at, set } = await onClock(t);
  const h = await supervise(t, { options: FIVE, lead: [at("10:02", work("a")), hang(), at("12:02", work("b")), at("12:03", work("c")), done("made"), say("Made.")], planner: [plan(["One"])] }, { mount });
  const sent = h.send("Make it.");
  await h.requested(2);
  await h.node.stop();
  await sent;
  await set("12:00");
  await h.send("Go on.");
  assert.equal(order(h), "AAAAPAAP", "two minutes before the stop and three after it");
});

test("the time the provider is away is not work", async (t) => {
  covers(t, "smart-planner#counts-only-work");
  const { mount, at } = await onClock(t);
  // The request is sent again after some seconds, by the real clock: five minutes less those are not five.
  const h = await supervise(t, { options: FIVE, lead: [work("a"), fail(503, { code: "engine_recovering", message: "engine is recovering; retry shortly" }), at("10:05", work("b")), at("10:06", work("c")), done("made"), say("Made.")], planner: [plan(["One"])] }, { mount, features: ["offline-wait"], options: { "offline-wait": { offlineWait: 5 } } });
  assert.equal((await h.send("Make it.")).text, "Made.");
  assert.equal(order(h), "AAAAPAAP");
});

test("a planner that would end its first look without a plan is told once to write it", async (t) => {
  covers(t, "smart-planner#plans-at-once");
  const h = await supervise(t, { lead: [work("a"), done("made"), say("Made.")], planner: [goOn(), plan(["One"])] });
  await h.send("Make it.");
  assert.equal(order(h), "APPAAP");
  assert.match(toolResults(plannerRequests(h)[1]).at(-1).text, /^This work has no plan yet\. Write the goal with set_goal and the tasks with write_tasks, then call finish_review again\.$/);
  const stubborn = await supervise(t, { lead: [work("a"), work("b"), say("Made.")], planner: [goOn(), goOn()] });
  await stubborn.send("Make it.");
  assert.equal(order(stubborn), "APPAAP", "it is not asked for one at every step");
});

test("a task that is only the answer is not taken: with work beside it the review ends, and alone it is refused with the reason", async (t) => {
  covers(t, "smart-planner#answer-is-no-task");
  const report = task("Write the final report", { result: "answer" });
  const write = (...tasks) => calls([{ name: "set_goal", args: { goal: "It is found." } }, { name: "write_tasks", args: { finished: [], tasks } }, { name: "finish_review", args: {} }]);
  const h = await supervise(t, { lead: [work("a"), done("made"), say("Made.")], planner: [write(task("One"), report)] });
  await h.send("Make it.");
  assert.equal(order(h), "APAAP");
  assert.match(lastText(ownRequests(h)[1]), /^Your current task \(task 1 of 1\): One\./);
  const [review] = records(h, "review");
  assert.match(review.decided.find((item) => item.tool === "write_tasks").answer, /Not taken, as the agent writes its answer by itself once no task is left: Write the final report\.$/);
  assert.match(review.text, /wrote 1 task: One; not taken, as only the answer: Write the final report/);
  const alone = await supervise(t, { lead: [work("a"), done("made"), say("Made.")], planner: [write(report), write({ ...report, result: "finding" }), plan(["One"])] });
  await alone.send("Make it.");
  assert.match(toolResults(plannerRequests(alone)[1])[1].text, /^Not taken, as the agent writes its answer by itself once no task is left: Write the final report\. Write the work that is left; when none is, write no task\.$/);
  assert.match(lastText(ownRequests(alone)[1]), /^Your current task \(task 1 of 1\): One\./, "calling it something else does not bring it in");
});

test("an agent compacted before its planner starts goes on as one without a planner", async (t) => {
  covers(t, "smart-planner#short-work-unplanned");
  const features = [...CORE, "checkpoint-reset", "rolling-drop", "compaction-limits-and-refusals"];
  const heavy = (name) => ({ name: "write", args: { file_path: `${name}.txt`, content: "y ".repeat(5000) } });
  const h = await supervise(t, { options: FIVE, lead: [say("z ".repeat(5000)), calls([heavy("a")]), say("Made.")] }, { features, agents: [smallAgent({ tools: ["write"], contextWindow: 6000 })], options: contextOptions({ "compaction-strategy": { compactionStrategy: "checkpoint" } }, features) });
  await h.send("Talk.");
  await h.send("Make it.");
  assert.ok(recordsOf(h, "compaction-strategy").some((record) => record.changed));
  assert.deepEqual(records(h, "told"), []);
  assert.equal(order(h), "AAAP", "the planner's only request is about the answer");
});
