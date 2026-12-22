// When a planner is called once it has started, and what it says of the agent's direction: the minutes it names, the
// options' when it names none, how they grow while it finds nothing to change, the moments that call it out of turn, and
// its messages to the agent. The number of calls the agent makes calls nobody but where it is too much for one task.
import assert from "node:assert/strict";
import { covers, test } from "../../../testing/index.mjs";
import { call, calls, done, goOn, lastText, letThrough, onClock, ownRequests, plan, plannerRequests, records, reviewIn, say, supervise, task, tell, work } from "./scripts.mjs";

const steps = (count) => Array.from({ length: count }, (_, index) => work(`f${index}`));
const whys = (h) => records(h, "review").map((record) => record.why);
/** How many requests the agent had made when each of its planner's came. */
const callsAt = (h) => {
  let made = 0;
  const at = [];
  for (const request of h.requests()) {
    if (plannerRequests(h).includes(request)) at.push(made);
    else made += 1;
  }
  return at;
};
/** The minutes each look set for the next one. */
const minutesSet = (h) => records(h, "plan").filter((record) => record.change.op === "review").map((record) => record.change.minutes);

test("a planner is called again after the minutes it named, however many calls the agent makes, and at once for a delivery", async (t) => {
  covers(t, "smart-planner#own-cadence", "smart-planner#called-out-of-turn");
  const { mount, at } = await onClock(t);
  const h = await supervise(t, {
    lead: [work("start"), ...steps(40), at("10:03", work("a")), at("10:04", work("b")), at("10:09", work("c")), at("10:10", work("d")), at("10:29", work("e")), done("made"), say("Made.")],
    planner: [plan(["One"], { minutes: 4 }), goOn(6), goOn(20), letThrough()],
  }, { mount });
  await h.send("Make it.");
  assert.deepEqual(callsAt(h), [1, 43, 45, 48]);
  assert.deepEqual(whys(h), ["start", "minutes", "minutes", "delivery"]);
  assert.match(reviewIn(plannerRequests(h)[1]), /4 minutes passed since you last looked\.$/);
  assert.match(reviewIn(plannerRequests(h)[1]), /1\. \[current, 42 calls, 4 minutes\] One: Do one/);
});

test("each look that changes nothing doubles the time to the next, up to the longest, and a message brings it back", async (t) => {
  covers(t, "smart-planner#longer-when-idle", "smart-planner.reviewAfterMinutes:typical", "smart-planner.longestUnreviewedMinutes:typical");
  const { mount, at } = await onClock(t);
  const times = ["10:09", "10:10", "10:29", "10:30", "10:59", "11:00", "11:09", "11:10"];
  const h = await supervise(t, { lead: [work("start"), ...times.map((time) => at(time, work(time.replace(":", "")))), done("made"), say("Made.")], planner: [plan(["One"]), goOn(), goOn(), tell("help", "Read the log."), goOn()] }, { mount });
  await h.send("Make it.");
  assert.deepEqual(callsAt(h), [1, 3, 5, 7, 9, 11]);
  assert.deepEqual(minutesSet(h), [10, 20, 30, 10, 20]);
});

test("a look that changes the plan brings the time back too", async (t) => {
  covers(t, "smart-planner#longer-when-idle");
  const { mount, at } = await onClock(t);
  const h = await supervise(t, {
    lead: [work("start"), at("10:10", work("a")), at("10:30", work("b")), at("10:40", work("c")), done("made"), done("made"), say("Made.")],
    planner: [plan(["One"]), goOn(), calls([{ name: "add_tasks", args: { tasks: [task("Two")] } }, { name: "finish_review", args: {} }]), goOn()],
  }, { mount });
  await h.send("Make it.");
  assert.deepEqual(whys(h), ["start", "minutes", "minutes", "minutes", "delivery"]);
  assert.deepEqual(minutesSet(h), [10, 20, 10, 20]);
});

test("the options bound the time: the shortest base, and the longest over what the planner names, or none", async (t) => {
  covers(t, "smart-planner.reviewAfterMinutes:min", "smart-planner.longestUnreviewedMinutes:min", "smart-planner.longestUnreviewedMinutes:unlimited");
  const run = async (times, options, planner) => {
    const { mount, at } = await onClock(t);
    const h = await supervise(t, { options, lead: [work("start"), ...times.map((time, index) => at(time, work(`t${index}`))), done("made"), say("Made.")], planner }, { mount });
    await h.send("Make it.");
    return whys(h);
  };
  const looked = ["start", "minutes", "delivery"];
  assert.deepEqual(await run(["10:01"], { reviewAfterMinutes: 1 }, [plan(["One"])]), looked);
  assert.deepEqual(await run(["10:29", "10:30"], {}, [plan(["One"], { minutes: 600 })]), looked);
  assert.deepEqual(await run(["10:01"], { longestUnreviewedMinutes: 1 }, [plan(["One"], { minutes: 600 })]), looked);
  assert.deepEqual(await run(["23:00"], { longestUnreviewedMinutes: null }, [plan(["One"], { minutes: 900 })]), ["start", "delivery"]);
});

test("a message the user sends while the agent works calls its planner after the next step", async (t) => {
  covers(t, "smart-planner#called-out-of-turn");
  let steered;
  const h = await supervise(t, {
    lead: [work("a"), { ...work("b"), until: () => steered }, work("c"), done("made"), say("Made.")],
    planner: [plan(["One"]), calls([{ name: "set_goal", args: { goal: "It is blue." } }]), goOn()],
  });
  const gate = Promise.withResolvers();
  steered = gate.promise;
  const sent = h.send("Make it.");
  await h.requested(3);
  await h.node.steer("lead", "Make it blue.");
  gate.resolve();
  await sent;
  assert.deepEqual(whys(h), ["start", "message", "delivery"]);
  assert.match(reviewIn(plannerRequests(h)[1]), /# What it was asked\n\nMake it\.\n\nThen: Make it blue\.\n\n[\s\S]*The user wrote to the agent\./);
});

test("a planner that suspects the agent left its task asks; one that is sure is firm, and the agent reads both last", async (t) => {
  covers(t, "smart-planner#asks-about-scope", "smart-planner#firm-about-scope", "smart-planner.correctionsBeforeSplit:typical");
  const { mount, at } = await onClock(t);
  const h = await supervise(t, {
    options: { correctionsBeforeSplit: 2 },
    lead: [work("a"), at("10:01", work("b")), at("10:02", work("c")), work("d"), work("e"), done("made"), say("Made.")],
    planner: [plan(["One"], { minutes: 1 }), tell("ask", "You opened the shop's page.", 1), tell("firm", "You are painting the shop."), goOn()],
  }, { mount });
  await h.send("Make it.");
  assert.equal(lastText(ownRequests(h)[2]), 'Hi, this is your planner. You opened the shop\'s page. Just to confirm: are you still working on your current task, "One"? That task is all you have to do now. If it is complete, call task_done.');
  assert.equal(lastText(ownRequests(h)[3]), 'This is your planner. You are painting the shop. That is not part of your task. Stop it here and go back to your current task, "One". If that is complete, call task_done.');
  assert.deepEqual(records(h, "told").map((record) => record.what), ["task", "ask", "firm"]);
  assert.deepEqual(whys(h), ["start", "minutes", "minutes", "corrected", "delivery"]);
  assert.match(reviewIn(plannerRequests(h)[3]), /You have corrected this agent 2 times\.[^\n]* If what is left of its current task is still large, write it again as several small tasks/);
});

test("a planner that helps sends advice in a message of its own kind, and helping often is no correction", async (t) => {
  covers(t, "smart-planner#helps-on-task");
  const { mount, at } = await onClock(t);
  const help = tell("help", "Read the log before you run it again.", 1);
  const h = await supervise(t, { options: { correctionsBeforeSplit: 1 }, lead: [work("a"), at("10:01", work("b")), at("10:02", work("c")), at("10:03", work("d")), done("made"), say("Made.")], planner: [plan(["One"], { minutes: 1 }), help, help, goOn()] }, { mount });
  await h.send("Make it.");
  assert.equal(lastText(ownRequests(h)[2]), 'This is your planner, with help for your current task, "One": Read the log before you run it again. Use it as far as it fits what you see. The task stays the same.');
  assert.deepEqual(records(h, "told").map((record) => record.what), ["task", "help", "help"]);
  assert.deepEqual(whys(h), ["start", "minutes", "minutes", "minutes", "delivery"], "never asked whether to split");
});

test("with no such limits, neither a long task nor corrections ask whether to split", async (t) => {
  covers(t, "smart-planner.callsBeforeSplit:unlimited", "smart-planner.correctionsBeforeSplit:unlimited");
  const h = await supervise(t, {
    options: { callsBeforeSplit: null, correctionsBeforeSplit: null },
    lead: [...steps(3), call("task_cancel_request", { reason: "x" }), work("z"), done("made"), say("Made.")],
    planner: [plan(["One"]), call("refuse", { why: "No." })],
  });
  await h.send("Make it.");
  assert.deepEqual(whys(h), ["start", "cancel", "delivery"]);
});

test("a limit of one call, or one correction, asks at the next step whether to split", async (t) => {
  covers(t, "smart-planner.callsBeforeSplit:min", "smart-planner.correctionsBeforeSplit:min");
  const long = await supervise(t, { options: { callsBeforeSplit: 1 }, lead: [work("a"), work("b"), done("made"), say("Made.")], planner: [plan(["One"])] });
  await long.send("Make it.");
  assert.deepEqual(whys(long), ["start", "large", "delivery"]);
  const corrected = await supervise(t, {
    options: { correctionsBeforeSplit: 1 },
    lead: [work("a"), call("task_cancel_request", { reason: "x" }), work("b"), done("made"), say("Made.")],
    planner: [plan(["One"]), call("refuse", { why: "No." })],
  });
  await corrected.send("Make it.");
  assert.deepEqual(whys(corrected), ["start", "cancel", "corrected", "delivery"]);
});
