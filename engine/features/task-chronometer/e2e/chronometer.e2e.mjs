// The task chronometer through the public API, on a clock the test moves: when the sentence comes, that each task and
// each agent has its own time, and that an agent without a task is told nothing.
import assert from "node:assert/strict";
import { covers, harness, test } from "../../../testing/index.mjs";
import { testClock, withClock } from "../../date-time/e2e/clock.mjs";
import smartPlanner from "../../smart-planner/feature.mjs";
import { call, calls, done, FROM_THE_START, ownRequests, plan, routesOf, say, toolResults, work } from "../../smart-planner/e2e/scripts.mjs";
import chronometer from "../feature.mjs";

const TOLD = /You have been working on your current task for (\d+) minutes?\.$/;
const minutesIn = (request) => toolResults(request).map((result) => Number(TOLD.exec(result.text)?.[1] ?? 0));

/** A harness on the test's clock, and `at(time, step)`: the step answered once the clock says that time. */
async function timed(t, { lead, planner, others = {}, plannersOf = {} }, spec = {}) {
  const clock = await testClock(t, "2026-12-22T10:00:00Z");
  const at = (time, step) => ({ ...step, until: () => clock.set(`2026-12-22T${time}:00Z`) });
  const scripts = (steps) => (typeof steps === "function" ? steps(at) : steps);
  const { features = [], options = {}, ...rest } = spec;
  return harness(t, {
    features: ["agent-definition", ...features, withClock(smartPlanner, clock.path), withClock(chronometer, clock.path)],
    agents: [{ tools: ["write"] }],
    options: { "smart-planner": { smartPlanner: true, ...FROM_THE_START, reviewAfterMinutes: 1000, longestUnreviewedMinutes: null }, "task-chronometer": { taskChronometer: true }, ...options },
    routes: routesOf({ agent: { lead: scripts(lead), ...Object.fromEntries(Object.entries(others).map(([id, steps]) => [id, scripts(steps)])) }, planner: { lead: planner, ...plannersOf } }),
    ...rest,
  });
}

test("every five minutes on a task the next result says how long, once in a step, and a new task counts anew", async (t) => {
  covers(t, "task-chronometer.taskChronometer:on", "task-chronometer.chronometerMinutes:typical", "task-chronometer#told-after-a-call", "task-chronometer#once-per-step", "task-chronometer#own-time-per-task");
  const h = await timed(t, {
    lead: (at) => [
      work("a"), at("10:04", work("b")), at("10:05", calls([{ name: "write", args: { file_path: "c.txt", content: "c" } }, { name: "write", args: { file_path: "d.txt", content: "d" } }])), at("10:09", work("e")),
      at("10:23", work("f")), at("10:24", done("made")), at("10:27", work("g")), at("10:30", work("h")), done("made"), work("i"), say("Both are made."),
    ],
    planner: [plan(["One", "Two"], { minutes: 900 })],
  });
  await h.send("Make two.");
  const [a, b, c, d, e, f, first, g, hh, second, i] = minutesIn(ownRequests(h).at(-1));
  assert.deepEqual([a, b], [0, 0]);
  assert.deepEqual([c, d].sort(), [0, 5], "one of the two results of the step");
  assert.deepEqual([e, f], [0, 23]);
  assert.deepEqual([first, g, hh], [0, 0, 6], "the second task started at 10:24");
  assert.deepEqual([second, i], [0, 0], "with no task left it is silent");
});

test("the interval is the option's, from a minute to a day", async (t) => {
  covers(t, "task-chronometer.chronometerMinutes:min", "task-chronometer.chronometerMinutes:max");
  const run = async (chronometerMinutes) => {
    const h = await timed(t, { lead: (at) => [work("a"), at("10:01", work("b")), at("20:00", work("c")), done("x"), say("Made.")], planner: [plan(["One"])] }, { options: { "task-chronometer": { taskChronometer: true, chronometerMinutes } } });
    await h.send("Make it.");
    return minutesIn(ownRequests(h).at(-1)).slice(0, 3);
  };
  assert.deepEqual(await run(1), [0, 1, 600]);
  assert.deepEqual(await run(1440), [0, 0, 0]);
});

test("a subagent has its own time, and only the agents given a chronometer are told", async (t) => {
  covers(t, "task-chronometer#own-time-per-agent", "task-chronometer.taskChronometer:per-agent", "task-chronometer.taskChronometer:off");
  const launch = (agent) => call("subagent", { description: "a part", agent, prompt: "Build it." });
  const h = await timed(
    t,
    {
      lead: (at) => [work("a"), launch("coder"), at("10:20", launch("tester")), done("x"), say("Made.")],
      planner: [plan(["One"], { minutes: 900 })],
      others: { coder: (at) => [at("10:06", work("b")), at("10:11", work("c")), done("x"), say("Built.")], tester: (at) => [work("d"), at("10:40", work("e")), done("x"), say("Tested.")] },
      plannersOf: { coder: [plan(["Part"])], tester: [plan(["Part"])] },
    },
    {
      features: ["subagents", "agent-messaging"],
      agents: [{ tools: ["write", "subagent"] }, { id: "coder", tools: ["write"] }, { id: "tester", tools: ["write"] }],
      swarm: { subagents: { enabled: true, agentIds: ["coder", "tester"], parallel: 1, serial: null, stopOthers: false } },
      agentOptions: { tester: { "task-chronometer": { taskChronometer: false } } },
    },
  );
  await h.send("Make it.");
  assert.deepEqual(minutesIn(ownRequests(h, "coder").at(-1)), [0, 5, 0]);
  assert.deepEqual(minutesIn(ownRequests(h, "tester").at(-1)), [0, 0, 0]);
  assert.deepEqual(minutesIn(ownRequests(h).at(-1)), [0, 11, 40, 0]);
});

test("an agent without a task is told nothing, and the node says when it has no planner", async (t) => {
  covers(t, "task-chronometer#silent-without-task");
  const h = await timed(t, { lead: (at) => [work("a"), at("12:00", work("b")), say("Made.")], planner: [] }, { options: { "smart-planner": { smartPlanner: false } } });
  assert.deepEqual(h.node.notes.filter((note) => /Chronometer/.test(note)), ["The Task Chronometer tells Lead nothing: without a Smart Planner it has no current task."]);
  await h.send("Make it.");
  assert.deepEqual(minutesIn(h.requests().at(-1)), [0, 0]);
});

test("where notices are messages of their own, so is this one", async (t) => {
  covers(t, "task-chronometer#user-message-placement");
  const h = await timed(t, { lead: (at) => [work("a"), at("10:07", work("b")), done("x"), say("Made.")], planner: [plan(["One"])] }, { features: ["nudges"], options: { nudges: { actNudge: false, toolErrorNudge: false, noticePlacement: "user-message" } } });
  await h.send("Make it.");
  const last = ownRequests(h).at(-1);
  assert.deepEqual(minutesIn(last), [0, 0, 0]);
  assert.ok(last.body.messages.some((message) => message.role === "user" && TOLD.test(typeof message.content === "string" ? message.content : message.content.map((part) => part.text).join(""))));
});
