// When a planner is called, and what it says of the agent's direction: its own cadence, the options' when it names
// none, the bounds over both, the moments that call it out of turn, and its messages to the agent.
import assert from "node:assert/strict";
import { covers, test } from "../../../testing/index.mjs";
import { testClock, withClock } from "../../date-time/e2e/clock.mjs";
import smartPlanner from "../feature.mjs";
import { call, calls, done, goOn, lastText, letThrough, ownRequests, plan, plannerRequests, records, reviewIn, say, supervise, work } from "./scripts.mjs";

const steps = (count) => Array.from({ length: count }, (_, index) => work(`f${index}`));
const whys = (h) => records(h, "review").map((record) => record.why);
/** How many calls the agent had made when each of its planner's requests came. */
const callsAt = (h) => {
  let made = 0;
  const at = [];
  for (const request of h.requests()) {
    if (plannerRequests(h).includes(request)) at.push(made);
    else made += 1;
  }
  return at;
};

test("a planner is called again when it asked to be, not before, and at once for a delivery", async (t) => {
  covers(t, "smart-planner#own-cadence", "smart-planner#called-out-of-turn", "smart-planner.longestUnreviewedCalls:typical");
  const h = await supervise(t, { lead: [...steps(12), done("made"), say("Made.")], planner: [plan(["One"], { calls: 4 }), goOn(6), goOn(20), letThrough()] });
  await h.send("Make it.");
  assert.deepEqual(callsAt(h).slice(0, 3), [1, 5, 11]);
  assert.deepEqual(whys(h), ["planning", "calls", "calls", "delivery"]);
  assert.match(reviewIn(plannerRequests(h)[1]), /The agent made 4 more tool calls since you last looked\.$/);
  assert.match(reviewIn(plannerRequests(h)[1]), /1\. \[current, 4 calls, 0 minutes\] One: Do one/);
});

test("a planner that names no cadence is called again after the calls the options say, and never later than the longest", async (t) => {
  covers(t, "smart-planner.reviewAfterCalls:typical", "smart-planner.reviewAfterCalls:min", "smart-planner.longestUnreviewedCalls:min");
  const planned = calls([{ name: "set_goal", args: { goal: "g" } }, { name: "write_tasks", args: { tasks: [{ title: "One", detail: "d" }] } }]);
  const three = await supervise(t, { options: { reviewAfterCalls: 3 }, lead: [...steps(5), done("x"), say("Made.")], planner: [planned, say("Fine.")] });
  await three.send("Make it.");
  assert.deepEqual(whys(three), ["planning", "calls", "delivery"]);
  const every = await supervise(t, { options: { reviewAfterCalls: 1 }, lead: [...steps(2), done("x"), say("Made.")], planner: [planned, say("Fine.")] });
  await every.send("Make it.");
  assert.deepEqual(whys(every), ["planning", "calls", "delivery"]);
  const bound = await supervise(t, { options: { longestUnreviewedCalls: 1 }, lead: [...steps(3), done("x"), say("Made.")], planner: [plan(["One"], { calls: 500 })] });
  await bound.send("Make it.");
  assert.deepEqual(whys(bound), ["planning", "calls", "calls", "delivery"]);
});

test("a planner is called again when its minutes, the options', or the longest have passed", async (t) => {
  covers(t, "smart-planner.reviewAfterMinutes:typical", "smart-planner.reviewAfterMinutes:min", "smart-planner.longestUnreviewedMinutes:typical", "smart-planner.longestUnreviewedMinutes:min");
  const run = async (times, options, planner) => {
    const clock = await testClock(t, "2026-12-22T10:00:00Z");
    const lead = [work("start"), ...times.map((time, index) => ({ ...work(`t${index}`), until: () => clock.set(`2026-12-22T${time}Z`) })), done("made"), say("Made.")];
    const h = await supervise(t, { options, lead, planner }, { mount: withClock(smartPlanner, clock.path) });
    await h.send("Make it.");
    return h;
  };
  const planned = calls([{ name: "set_goal", args: { goal: "g" } }, { name: "write_tasks", args: { tasks: [{ title: "One", detail: "d" }] } }]);
  const own = await run(["10:05:00", "10:07:00"], {}, [plan(["One"], { minutes: 6 })]);
  assert.deepEqual(whys(own), ["planning", "minutes", "delivery"]);
  assert.match(reviewIn(plannerRequests(own)[1]), /7 minutes passed since you last looked\.$/);
  assert.deepEqual(whys(await run(["10:09:59", "10:10:00"], {}, [planned, say("Fine.")])), ["planning", "minutes", "delivery"], "the option's ten");
  assert.deepEqual(whys(await run(["10:00:59", "10:01:00"], { reviewAfterMinutes: 1 }, [planned, say("Fine.")])), ["planning", "minutes", "delivery"]);
  assert.deepEqual(whys(await run(["10:29:00", "10:30:00"], {}, [plan(["One"], { minutes: 600 })])), ["planning", "minutes", "delivery"]);
  assert.deepEqual(whys(await run(["10:01:00"], { longestUnreviewedMinutes: 1 }, [plan(["One"], { minutes: 600 })])), ["planning", "minutes", "delivery"]);
});

test("with no longest, only the planner's own cadence counts", async (t) => {
  covers(t, "smart-planner.longestUnreviewedCalls:unlimited", "smart-planner.longestUnreviewedMinutes:unlimited");
  const h = await supervise(t, { options: { longestUnreviewedCalls: null, longestUnreviewedMinutes: null }, lead: [...steps(35), done("x"), say("Made.")], planner: [plan(["One"], { calls: 500, minutes: 900 })] });
  await h.send("Make it.");
  assert.deepEqual(whys(h), ["planning", "delivery"]);
});

test("a message the user sends while the agent works calls its planner after the next step", async (t) => {
  covers(t, "smart-planner#called-out-of-turn");
  let steered;
  const h = await supervise(t, {
    lead: [work("a"), { ...work("b"), until: () => steered }, work("c"), done("made"), say("Made.")],
    planner: [plan(["One"]), call("set_goal", { goal: "It is blue." }), goOn()],
  });
  const gate = Promise.withResolvers();
  steered = gate.promise;
  const sent = h.send("Make it.");
  await h.requested(3);
  await h.node.steer("lead", "Make it blue.");
  gate.resolve();
  await sent;
  assert.deepEqual(whys(h), ["planning", "message", "delivery"]);
  assert.match(reviewIn(plannerRequests(h)[1]), /# What it was asked\n\nMake it\.\n\nThen: Make it blue\.\n\n[\s\S]*The user wrote to the agent\./);
});

test("a planner that suspects the agent left its task asks; one that is sure is firm, and the agent reads both last", async (t) => {
  covers(t, "smart-planner#asks-about-scope", "smart-planner#firm-about-scope", "smart-planner.correctionsBeforeSplit:typical");
  const say_ = (kind, line) => calls([{ name: "message_agent", args: { kind, line } }, { name: "finish_review", args: { after_calls: 1, after_minutes: 30 } }]);
  const h = await supervise(t, {
    options: { correctionsBeforeSplit: 2 },
    lead: [...steps(5), done("made"), say("Made.")],
    planner: [plan(["One"], { calls: 1 }), say_("ask", "You opened the shop's page."), say_("firm", "You are painting the shop."), goOn()],
  });
  await h.send("Make it.");
  assert.equal(lastText(ownRequests(h)[2]), 'Hi, this is your planner. You opened the shop\'s page. Just to confirm: are you still working on your current task, "One"? That task is all you have to do now. If it is complete, call task_done.');
  assert.equal(lastText(ownRequests(h)[3]), 'This is your planner. You are painting the shop. That is not part of your task. Stop it here and go back to your current task, "One". If that is complete, call task_done.');
  assert.deepEqual(records(h, "told").map((record) => record.what), ["task", "ask", "firm"]);
  assert.deepEqual(whys(h), ["planning", "calls", "calls", "corrected", "delivery"]);
  assert.match(reviewIn(plannerRequests(h)[3]), /You have corrected this agent 2 times\.[^\n]* If what is left of its current task is still large, write it again as several small tasks/);
});

test("a planner that helps sends advice in a message of its own kind, and helping often is no correction", async (t) => {
  covers(t, "smart-planner#helps-on-task");
  const help = calls([{ name: "message_agent", args: { kind: "help", line: "Read the log before you run it again." } }, { name: "finish_review", args: { after_calls: 1, after_minutes: 30 } }]);
  const h = await supervise(t, { options: { correctionsBeforeSplit: 1 }, lead: [...steps(4), done("made"), say("Made.")], planner: [plan(["One"], { calls: 1 }), help, help, goOn()] });
  await h.send("Make it.");
  assert.equal(lastText(ownRequests(h)[2]), 'This is your planner, with help for your current task, "One": Read the log before you run it again. Use it as far as it fits what you see. The task stays the same.');
  assert.deepEqual(records(h, "told").map((record) => record.what), ["task", "help", "help"]);
  assert.deepEqual(whys(h), ["planning", "calls", "calls", "calls", "delivery"], "never asked whether to split");
});

test("with no such limits, neither a long task nor corrections ask whether to split", async (t) => {
  covers(t, "smart-planner.callsBeforeSplit:unlimited", "smart-planner.correctionsBeforeSplit:unlimited");
  const h = await supervise(t, {
    options: { callsBeforeSplit: null, correctionsBeforeSplit: null },
    lead: [...steps(3), call("task_cancel_request", { reason: "x" }), work("z"), done("made"), say("Made.")],
    planner: [plan(["One"]), call("refuse", { why: "No." })],
  });
  await h.send("Make it.");
  assert.deepEqual(whys(h), ["planning", "cancel", "delivery"]);
});

test("a limit of one call, or one correction, asks at the next step whether to split", async (t) => {
  covers(t, "smart-planner.callsBeforeSplit:min", "smart-planner.correctionsBeforeSplit:min");
  const long = await supervise(t, { options: { callsBeforeSplit: 1 }, lead: [work("a"), work("b"), done("made"), say("Made.")], planner: [plan(["One"])] });
  await long.send("Make it.");
  assert.deepEqual(whys(long), ["planning", "large", "delivery"]);
  const corrected = await supervise(t, {
    options: { correctionsBeforeSplit: 1 },
    lead: [work("a"), call("task_cancel_request", { reason: "x" }), work("b"), done("made"), say("Made.")],
    planner: [plan(["One"]), call("refuse", { why: "No." })],
  });
  await corrected.send("Make it.");
  assert.deepEqual(whys(corrected), ["planning", "cancel", "corrected", "delivery"]);
});
