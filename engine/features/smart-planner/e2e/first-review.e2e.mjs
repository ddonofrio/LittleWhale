// When an agent's planner comes in: not for a short piece of work of a subagent, whose answer its parent reads, and
// before the step the option says for one that goes on; an answer to the user is judged however short the work was. The
// option is at its starting value, 4, but where a test says otherwise.
import assert from "node:assert/strict";
import { covers, test } from "../../../testing/index.mjs";
import { testClock, withClock } from "../../date-time/e2e/clock.mjs";
import { contextOptions, CORE, recordsOf, smallAgent } from "../../compaction-strategy/e2e/helpers.mjs";
import smartPlanner from "../feature.mjs";
import { call, calls, done, goOn, isPlanner, lastText, ownRequests, plan, plannerRequests, records, reviewIn, say, supervise, toolResults, work } from "./scripts.mjs";

const FOURTH = { firstReviewStep: 4 };
/** The order of an agent's requests, its own as A and its planner's as P. */
const order = (h, id = "lead") => h.requests(id).map((request) => (isPlanner(request) ? "P" : "A")).join("");

const team = (scripts) => [
  { ...scripts, options: FOURTH },
  { features: ["subagents", "agent-messaging"], agents: [{ tools: ["write", "subagent"] }, { id: "scout", tools: ["write"] }], swarm: { subagents: { enabled: true, agentIds: ["scout"], parallel: 1, serial: null, stopOthers: false } } },
];
const launch = call("subagent", { description: "x", agent: "scout", prompt: "Where is it?" });

test("a subagent that answers after no, one, or two steps of tool calls starts no planner, whatever it answers", async (t) => {
  covers(t, "smart-planner#short-work-unplanned", "smart-planner.firstReviewStep:typical");
  for (const [scout, steps] of [
    [[say("Shall I look?")], "A"],
    [[work("n"), say("In a.txt.")], "AA"],
    [[work("n"), done("found"), say("In a.txt.")], "AAA"],
  ]) {
    const h = await supervise(t, ...team({ lead: [launch, say("Found.")], others: { scout } }));
    assert.equal((await h.send("Find it.")).text, "Found.");
    assert.equal(order(h, "scout"), steps);
    assert.match(toolResults(ownRequests(h)[1])[0].text, /(Shall I look\?|In a\.txt\.)\n<\/task_result>\n<\/task>$/, "untouched");
    if (steps === "AAA") assert.match(toolResults(ownRequests(h, "scout").at(-1)).at(-1).text, /^There is no task list yet\./);
  }
});

test("what a short subagent left reaches its parent, and it shows under the parent's task", async (t) => {
  covers(t, "smart-planner#short-work-unplanned");
  const h = await supervise(t, ...team({
    lead: [work("a"), work("b"), work("c"), launch, done("found"), say("Found.")],
    planner: [plan(["Find it"], { calls: 1 })],
    others: { scout: [work("n"), call("leave_pending", { item: "It is there twice.", blocks_task: true }), say("In a.txt.")] },
  }));
  assert.equal((await h.send("Find it.")).text, "Found.");
  assert.equal(order(h, "scout"), "AAA");
  assert.match(toolResults(ownRequests(h)[4]).at(-1).text, /In a\.txt\.\n<\/task_result>\n<\/task>\n\nscout-1 leaves this to you\.\n\nWaiting for you:\n- It is there twice\.$/);
  assert.match(reviewIn(plannerRequests(h)[1]), /Launched for it: scout-1 delivered/);
  const session = h.eventsOf("agent").find((event) => event.agentId === "scout" && event.change === "started").session;
  assert.match(records(h, "delivery", session)[0].text, /^The answer of scout-1 was delivered \(as-is, step 3\)/);
});

test("an answer to the user after one call, with the work unfinished, is sent back by the planner, whose tasks the agent then has", async (t) => {
  covers(t, "smart-planner#user-answer-judged");
  const h = await supervise(t, {
    options: FOURTH,
    lead: [work("a"), say("Done!"), done("b.txt is there"), say("Both are there.")],
    planner: [calls([{ name: "add_tasks", args: { tasks: [{ title: "Write b.txt", detail: "Beside a.txt." }] } }, { name: "send_back", args: { message: "b.txt is missing." } }])],
  });
  assert.equal((await h.send("Write a.txt and b.txt.")).text, "Both are there.");
  assert.match(reviewIn(plannerRequests(h)[0]), /The agent wants to deliver\.$/);
  assert.match(lastText(ownRequests(h)[2]), /^Your planner read your answer\. It is not finished: b\.txt is missing\.\nYour current task \(task 1 of 1\): Write b\.txt\./);
  assert.match(toolResults(ownRequests(h)[3]).at(-1).text, /^Done: Write b\.txt\./, "its task tools know the task before the fourth step too");
  assert.equal(order(h).slice(0, 4), "AAPA", "no review of a step before the fourth");
});

test("a question to the user before any work is sent back, and a greeting is delivered with no planner request", async (t) => {
  covers(t, "smart-planner#user-answer-judged");
  const asks = await supervise(t, { options: FOURTH, lead: [say("Shall I start with a.txt?"), work("a"), say("Made.")], planner: [call("send_back", { message: "You decide. Start." })] });
  assert.equal((await asks.send("Write the files.")).text, "Made.");
  assert.equal(order(asks), "APAAP");
  assert.match(lastText(ownRequests(asks)[1]), /You decide\. Start\./);
  const greets = await supervise(t, { options: FOURTH, lead: [say("Hello!")] });
  assert.equal((await greets.send("Hi.")).text, "Hello!");
  assert.equal(order(greets), "A");
});

test("an agent that goes on is reviewed before its fourth step, then at every step until it has tasks", async (t) => {
  covers(t, "smart-planner#comes-in-later");
  const h = await supervise(t, { options: FOURTH, lead: [work("a"), work("b"), work("c"), work("d"), work("e"), work("f"), done("made"), say("Made.")], planner: [goOn(), goOn(), plan(["One"])] });
  await h.send("Make it.");
  assert.equal(order(h), "AAAPAPAPAAAP");
  assert.match(lastText(ownRequests(h)[5]), /^Your current task \(task 1 of 1\): One\./);
});

test("with the option at 1 the planner looks after the first step and judges a short answer; at its largest it looks at no step", async (t) => {
  covers(t, "smart-planner.firstReviewStep:min", "smart-planner.firstReviewStep:max");
  const first = await supervise(t, { options: { firstReviewStep: 1 }, lead: [work(), done("made"), say("Made.")], planner: [plan(["One"])] });
  await first.send("Make it.");
  assert.equal(order(first), "APAAP");
  const never = await supervise(t, { options: { firstReviewStep: 1000 }, lead: [work("a"), work("b"), work("c"), say("Made.")] });
  assert.equal((await never.send("Make it.")).text, "Made.");
  assert.equal(order(never), "AAAAP", "but for the answer to the user");
});

test("an agent whose first step was long is reviewed before its second, and a quick one is not", async (t) => {
  covers(t, "smart-planner#comes-in-by-time", "smart-planner.firstReviewMinutes:typical", "smart-planner.firstReviewMinutes:min", "smart-planner.firstReviewMinutes:max", "smart-planner.firstReviewMinutes:unlimited");
  for (const [firstReviewMinutes, end, expected] of [[2, "10:06", "APAAP"], [2, "10:01", "AAAP"], [1, "10:01", "APAAP"], [1440, "10:06", "AAAP"], [null, "23:59", "AAAP"]]) {
    const clock = await testClock(t, "2026-12-22T10:00:00Z");
    const h = await supervise(t, { options: { ...FOURTH, firstReviewMinutes }, lead: [{ ...work("a"), until: () => clock.set(`2026-12-22T${end}:00Z`) }, done("made"), say("Made.")], planner: expected === "APAAP" ? [plan(["One"])] : [] }, { mount: withClock(smartPlanner, clock.path) });
    await h.send("Make it.");
    assert.equal(order(h), expected, `${firstReviewMinutes} minutes, a step until ${end}`);
  }
});

test("what the user asks after an answer starts a new piece of work; what it asks before one does not", async (t) => {
  covers(t, "smart-planner#counts-each-work");
  const h = await supervise(t, {
    options: FOURTH,
    lead: [work("a"), work("b"), work("c"), done("made"), say("Made."), say("Hello."), work("d"), work("e"), work("f"), done("made"), say("Made too.")],
    planner: [plan(["One"]), call("let_through", {}), plan(["Two"])],
  });
  await h.send("Make it.");
  assert.equal(order(h), "AAAPAAP");
  assert.equal((await h.send("Hi.")).text, "Hello.");
  assert.equal(order(h), "AAAPAAPA");
  await h.send("Make another.");
  assert.equal(order(h), "AAAPAAPAAAAPAAP", "three steps again before the planner looks at one");

  const gate = Promise.withResolvers();
  const steered = await supervise(t, { options: FOURTH, lead: [{ ...work("a"), until: () => gate.promise }, work("b"), work("c"), work("d"), done("made"), say("Made.")], planner: [plan(["One"])] });
  const sent = steered.send("Make it.");
  await steered.requested(1);
  await steered.node.steer("lead", "Make it blue.");
  gate.resolve();
  await sent;
  assert.equal(order(steered), "AAAPAAAP", "the message belongs to the work in hand");
});

test("a compaction before the planner comes in is followed by an orientation without it", async (t) => {
  covers(t, "smart-planner#short-work-unplanned");
  const features = [...CORE, "checkpoint-reset", "rolling-drop", "compaction-limits-and-refusals"];
  const heavy = (name) => ({ name: "write", args: { file_path: `${name}.txt`, content: "y ".repeat(5000) } });
  const h = await supervise(t, { options: FOURTH, lead: [say("z ".repeat(5000)), calls([heavy("a")]), say("Made.")] }, { features, agents: [smallAgent({ tools: ["write"], contextWindow: 6000 })], options: contextOptions({ "compaction-strategy": { compactionStrategy: "checkpoint" } }, features) });
  await h.send("Talk.");
  await h.send("Make it.");
  assert.ok(recordsOf(h, "compaction-strategy").some((record) => record.changed));
  assert.ok(records(h, "told").some((record) => record.what === "orientation" && !record.planned));
  assert.equal(order(h), "AAAP", "the planner's only request is about the answer");
});
