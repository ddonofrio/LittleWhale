// A provider that is away while a planner is at work, through the public API on the scripted model: the review waits and
// goes on from where it was, its agent never goes on or delivers without it, and the time of the wait is nobody's. The
// scripted provider answers 503 to a planner as many times as its script says, and serves again.
import assert from "node:assert/strict";
import { covers, fail, hang, test } from "../../../testing/index.mjs";
import { withClock } from "../../date-time/e2e/clock.mjs";
import smartPlanner from "../feature.mjs";
import { call, done, goOn, letThrough, onClock, ownRequests, plan, plannerRequests, records, say, supervise, toolResults, wholeText, work } from "./scripts.mjs";

/** What a local server answers while its engine comes back. */
const away = () => fail(503, { code: "engine_recovering", message: "engine is recovering; retry shortly (last failure: out of memory)" });
const RETRIES = { modelRetries: 3, retryInitialDelayMs: 100 };
const WAITS = { features: ["offline-wait", "model-request-retry"], options: { "offline-wait": { offlineWait: 5 }, "model-request-retry": RETRIES } };

const ofFeature = (h, feature) => h.sessionEvents().filter((event) => event.type === `plugin:littlewhale/${feature}`).map((event) => event.data);
const waits = (h) => ofFeature(h, "offline-wait");
const notices = (h, feature) => h.eventsOf("notice").filter((event) => event.feature === feature).map((event) => event.text);

test("a provider away in the middle of a step's review is waited for, and what the planner had said holds once", async (t) => {
  covers(t, "smart-planner#outage-waited", "offline-wait#side-request-waits");
  const { mount, at } = await onClock(t);
  const h = await supervise(t, {
    lead: [work("a"), at("10:10", work("b")), done("made"), say("Made.")],
    planner: [plan(["One"]), call("message_agent", { kind: "help", line: "Read the log first." }), away(), away(), goOn()],
  }, { ...WAITS, mount });
  const answer = await h.send("Make it.");
  assert.deepEqual([answer.reason, answer.text], ["completed", "Made."]);

  const [, review] = records(h, "review");
  assert.deepEqual([review.error, review.requests, review.decided.map((item) => item.tool)], [null, 2, ["message_agent", "finish_review"]]);
  const [first, second, third] = plannerRequests(h).slice(2, 5).map((request) => request.body);
  assert.deepEqual([second, third], [first, first], "the same request, sent again");
  assert.equal(records(h, "told").filter((record) => record.what === "help").length, 1);
  const own = ownRequests(h);
  assert.equal(own.length, 4);
  assert.equal(wholeText(own.at(-1)).split("Read the log first.").length - 1, 1, "the agent was told once");

  // The agent's step after the review starts once the provider is back.
  const events = h.sessionEvents().map((event) => event.data?.state ?? (event.type === "step/start" ? "step" : null)).filter(Boolean);
  assert.equal(events[events.indexOf("offline") + 1], "restored");
  assert.deepEqual(waits(h).map((record) => [record.state, record.who]), [["offline", "the planner of lead"], ["restored", "the planner of lead"]]);
  assert.equal(notices(h, "smart-planner").filter((text) => /failed/.test(text)).length, 0);
  await h.seen("notice", (event) => event.feature === "offline-wait" && /is back/.test(event.text));
  assert.equal(notices(h, "offline-wait").length, 2);
});

test("a provider away while an answer is judged is waited for, and the answer is judged", async (t) => {
  covers(t, "smart-planner#outage-waited");
  const h = await supervise(t, { lead: [work(), done("made"), say("Made.")], planner: [plan(["One"]), away(), letThrough()] }, WAITS);
  const answer = await h.send("Make it.");
  assert.equal(answer.text, "Made.");
  assert.deepEqual(records(h, "delivery").map((record) => record.how), ["reviewed"]);
  assert.deepEqual(records(h, "held"), []);
  assert.deepEqual(waits(h).map((record) => record.state), ["offline", "restored"]);
});

test("a tool call that asks the planner outlives its time limit only by the time the provider is away", async (t) => {
  covers(t, "smart-planner#outage-waited", "tool-call-timeout#outage-not-counted");
  // The provider is asked again after 3 s, longer than the call may last.
  const h = await supervise(t, {
    lead: [work(), call("task_cancel_request", { reason: "It is there already." }), say("It was there.")],
    planner: [plan(["One"]), away(), call("accept", {}), letThrough()],
  }, { features: [...WAITS.features, "tool-call-timeout"], options: { ...WAITS.options, "tool-call-timeout": { toolTimeout: 2 } } });
  await h.send("Make it.");
  assert.match(toolResults(ownRequests(h)[2]).at(-1).text, /^Dropped: One\./);
});

test("the time a provider is away is not the review's", async (t) => {
  covers(t, "smart-planner#outage-waited");
  const clock = await onClock(t);
  // A minute of the limit is two seconds here; the first resend comes after three.
  const h = await supervise(t, { options: { plannerTimeoutMinutes: 1 }, lead: [work("a"), done("x"), say("Made.")], planner: [away(), plan(["One"])] }, { ...WAITS, mount: withClock(smartPlanner, clock.path, { minuteMs: 2000 }) });
  assert.equal((await h.send("Make it.")).text, "Made.");
  assert.deepEqual(records(h, "review").map((record) => record.error), [null, null]);
});

test("a planner's request that fails for a moment is retried by the harness's own retries, none of them the planner's", async (t) => {
  covers(t, "model-request-retry#side-request-retried", "smart-planner.plannerRetries:min");
  const h = await supervise(t, { options: { plannerRetries: 0 }, lead: [work("a"), done("x"), say("Made.")], planner: [fail(500, { message: "internal error" }), fail(500, { message: "internal error" }), plan(["One"])] }, WAITS);
  assert.equal((await h.send("Make it.")).text, "Made.");
  assert.deepEqual(records(h, "review").map((record) => [record.error, record.requests]), [[null, 1], [null, 1]]);
  assert.deepEqual(ofFeature(h, "model-request-retry").map((record) => [record.kind, record.retry, record.who]), [["retry", 1, "the planner of lead"], ["retry", 2, "the planner of lead"]]);
});

test("a planner's answer that goes silent is retried as a stalled answer of the agent is", async (t) => {
  covers(t, "stream-timeouts#side-stall-retried");
  const h = await supervise(t, { lead: [work("a"), done("x"), say("Made.")], planner: [hang({ afterChunks: 1 }), plan(["One"])] }, {
    features: ["stream-timeouts"],
    options: { "stream-timeouts": { firstTokenTimeout: 300, stallTimeout: 1, stallRetries: 1 } },
  });
  assert.equal((await h.send("Make it.")).text, "Made.");
  assert.deepEqual(ofFeature(h, "stream-timeouts").map((record) => [record.kind, record.who]), [["retry", "the planner of lead"]]);
  assert.equal(records(h, "review")[0].error, null);
});

test("a stop while a planner waits for its provider ends the turn at once", async (t) => {
  covers(t, "smart-planner#stop-is-a-stop");
  const h = await supervise(t, { lead: [work(), say("Hello.")], planner: [away()] }, WAITS);
  const sent = h.send("Make it.");
  await h.seen("session", (event) => event.event.type === "plugin:littlewhale/offline-wait");
  await h.node.stop();
  assert.equal((await sent).reason, "stopped");
  assert.equal(plannerRequests(h).length, 1);
  assert.deepEqual(waits(h).map((record) => record.state), ["offline"]);
});

test("with the wait off, a planner whose provider is away fails as its agent would", async (t) => {
  covers(t, "smart-planner#planner-away");
  const h = await supervise(t, { lead: [work("a"), work("b"), done("x"), say("Made.")], planner: [away(), plan(["One"])] }, { features: WAITS.features, options: { "offline-wait": { offlineWait: 0 }, "model-request-retry": { modelRetries: 0 } } });
  assert.equal((await h.send("Make it.")).text, "Made.");
  assert.match(records(h, "review")[0].error, /engine is recovering/);
  assert.deepEqual(waits(h), []);
});
