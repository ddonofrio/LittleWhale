// The goal-mode feature through the public API, on the scripted model: the client's goal command and the goals
// family's tools create a goal; rounds start while the agent is idle, after the configured delay, until the goal is
// complete, paused for rounds without progress, or out of rounds; a round that only starts a background job
// suspends the goal until the job wakes the agent; questions wait while a goal runs; and a continued session's goal
// waits for the client to resume it.
import assert from "node:assert/strict";
import { call, covers, harness, say, test, toolNames, toolResults } from "../../../testing/index.mjs";

const POSIX = { skip: process.platform === "win32" };

/** Every user message text of a request, joined. */
function userTexts(request) {
  return request.body.messages.filter((message) => message.role === "user").map((message) => (typeof message.content === "string" ? message.content : message.content.map((part) => part.text ?? "").join(""))).join("\n");
}

/** The goal the client's command shows for the lead's session. */
async function goalOf(h) {
  return (await h.node.command("goal", { session: h.node.session, action: "show" })).goal;
}

/** Wait until the lead's log holds `count` ended turns. */
function turnsEnded(h, count) {
  return h.seen("session", (event) => event.session === h.node.session && event.event.type === "turn/end" && h.sessionEvents().filter((item) => item.type === "turn/end").length >= count, 30_000);
}

/** A short pause, for something that must not happen. */
const quiet = (ms = 1500) => new Promise((resolve) => setTimeout(resolve, ms));

/** A call of update_goal built from the last get_goal result of the request. */
function updateFromGet(action, extra = {}) {
  return (request) => {
    const { goal } = JSON.parse(toolResults(request).at(-1).text);
    return call("update_goal", { goal_id: goal.id, revision: goal.revision, action, ...extra });
  };
}

/**
 * Open a node whose lead holds goals, greet it so its session exists, and create a goal with the client's command.
 * A script given as a list is the lead's, after the greeting's answer; one given by agent starts with it itself.
 */
async function withGoal(t, { options = {}, script, tools = [], objective = "Write three pages.", ...rest }) {
  const h = await harness(t, {
    features: ["goal-mode"],
    agents: [{ tools }],
    options: { "goal-mode": { goals: true, goalRoundDelaySeconds: 0, goalStallRounds: null, goalMaxRounds: null, goalWaits: true, ...options } },
    script: Array.isArray(script) ? [say("Hello."), ...script] : script,
    ...rest,
  });
  await h.send("Hello.");
  const created = await h.node.command("goal", { session: h.node.session, action: "create", objective });
  assert.equal(created.ok, true, created.text);
  return { h, created };
}

test("the goal command creates an active goal and a round starts that names the objective and the round", async (t) => {
  covers(t, "goal-mode#command-creates", "goal-mode#round-starts", "goal-mode.goals:on", "goal-mode.goalMaxRounds:typical", "goal-mode.goalRoundDelaySeconds:min");
  const { h, created } = await withGoal(t, { options: { goalMaxRounds: 2 }, script: [say("Round one."), say("Round two.")] });
  assert.match(created.text, /^Goal created\nStatus: active\nObjective: Write three pages\.\nRounds: 0\/2\nActivation: armed/);
  await h.requested(2);
  const round = userTexts(h.requests()[1]);
  assert.match(round, /<goal_round>\nObjective: "Write three pages\."\nRound: 1\/2\n/);
});

test("at the round cap no round starts, and the goal is blocked with the reason round-limit", async (t) => {
  covers(t, "goal-mode#max-rounds", "goal-mode.goalStallRounds:max", "goal-mode.goalStallRounds:unlimited");
  const { h } = await withGoal(t, { options: { goalMaxRounds: 2, goalStallRounds: 20 }, script: [say("Round one."), say("Round two.")] });
  await turnsEnded(h, 3);
  await quiet();
  assert.equal(h.requests().length, 3);
  const goal = await goalOf(h);
  assert.equal(goal.phase, "blocked");
  assert.equal(goal.blockedReason.code, "round-limit");
});

test("create_goal from the user's request, then get_goal and update_goal complete in a round, ends the goal", async (t) => {
  covers(t, "tool.create_goal:valid", "tool.get_goal:valid", "tool.update_goal:valid", "goal-mode#complete-stops", "goal-mode.goalMaxRounds:unlimited");
  const h = await harness(t, {
    features: ["goal-mode"],
    agents: [{ tools: ["create_goal", "get_goal", "update_goal"] }],
    options: { "goal-mode": { goals: true, goalRoundDelaySeconds: 0, goalMaxRounds: null } },
    script: [call("create_goal", { objective: "Write three pages." }), say("Goal set."), call("get_goal", {}), updateFromGet("complete"), say("All three pages exist.")],
  });
  await h.send("Keep writing pages until there are three.");
  assert.match(toolResults(h.requests()[1]).at(-1).text, /"phase":"active"/);
  await turnsEnded(h, 2);
  await quiet();
  assert.equal(h.requests().length, 5);
  assert.match(toolResults(h.requests()[3]).at(-1).text, /"phase":"active","roundsStarted":1/);
  assert.match(userTexts(h.requests()[4]), /<goal_complete>/);
  assert.equal((await goalOf(h)).phase, "complete");
});

test("create_goal in a turn no human message started fails with DeepSeek Harness's authority error", async (t) => {
  covers(t, "tool.create_goal:boundary", "goal-mode#create-needs-human", "goal-mode.goalMaxRounds:min");
  const { h } = await withGoal(t, { tools: ["create_goal"], options: { goalMaxRounds: 1 }, script: [call("create_goal", { objective: "Another." }), say("Could not.")] });
  await turnsEnded(h, 2);
  assert.match(toolResults(h.requests()[2]).at(-1).text, /this goal operation requires a direct human turn on a top-level agent/);
});

test("update_goal without an action, or with a stale revision, comes back as an error", async (t) => {
  covers(t, "tool.update_goal:invalid-arguments", "tool.update_goal:failure");
  const h = await harness(t, {
    features: ["goal-mode"],
    agents: [{ tools: ["create_goal", "update_goal"] }],
    options: { "goal-mode": { goals: true, goalRoundDelaySeconds: 0, goalMaxRounds: 1 } },
    script: [
      call("create_goal", { objective: "Write a page." }),
      (request) => call("update_goal", { goal_id: JSON.parse(toolResults(request).at(-1).text).goal.id, revision: 1 }),
      (request) => call("update_goal", { goal_id: JSON.parse(toolResults(request).at(-2).text).goal.id, revision: 9, action: "pause" }),
      say("Errors."),
      say("Round one."),
    ],
  });
  await h.send("Keep writing a page until it is done.");
  const [, missing, stale] = toolResults(h.requests()[3]).map((result) => result.text);
  assert.match(missing, /invalid arguments: missing required property "action"/);
  assert.match(stale, /revision/i);
});

test("without goals for the agent, the goal tools are not offered, and a note says so", async (t) => {
  covers(t, "tool.create_goal:unavailable", "goal-mode.goals:off");
  const h = await harness(t, { features: ["goal-mode"], agents: [{ tools: ["create_goal"] }], options: { "goal-mode": { goals: false } }, script: [say("Hi.")] });
  assert.deepEqual(h.node.notes, ["The tool create_goal is not offered to Lead: the harness does not let it hold goals (goals is off)."]);
  await h.send("Hi.");
  await assert.rejects(h.node.command("goal", { session: h.node.session, action: "create", objective: "x" }), /No feature of this node offers the command "goal"/);
});

test("a round starts only after the configured delay", async (t) => {
  covers(t, "goal-mode#round-delay", "goal-mode.goalRoundDelaySeconds:typical", "goal-mode.goalMaxRounds:max");
  const { h } = await withGoal(t, { options: { goalRoundDelaySeconds: 1, goalMaxRounds: 10_000 }, script: [say("Round one.")], onExhausted: "repeat-last" });
  const created = Date.now();
  await h.requested(2);
  assert.ok(Date.now() - created >= 950, `the round waited ${Date.now() - created} ms`);
  await h.node.command("goal", { session: h.node.session, action: "pause" });
});

test("after the configured rounds without a successful tool call the goal is paused with Kilo Code's reason", async (t) => {
  covers(t, "goal-mode#stall-pauses", "goal-mode.goalStallRounds:typical");
  const { h } = await withGoal(t, { options: { goalStallRounds: 2 }, script: [say("Thinking."), say("Still thinking.")] });
  await h.seen("notice", (event) => event.feature === "goal-mode");
  await quiet();
  assert.equal(h.requests().length, 3);
  assert.equal((await goalOf(h)).phase, "paused");
  assert.equal(h.eventsOf("notice").find((event) => event.feature === "goal-mode").text, "The goal was paused: No successful action or explicit completion report. Review the conversation before resuming.");
});

test("one round without progress pauses the goal at the smallest limit", async (t) => {
  covers(t, "goal-mode.goalStallRounds:min");
  const { h } = await withGoal(t, { options: { goalStallRounds: 1 }, script: [say("Thinking.")] });
  await h.seen("notice", (event) => event.feature === "goal-mode");
  assert.equal((await goalOf(h)).phase, "paused");
  assert.equal(h.requests().length, 2);
});

test("a round that only starts a background job suspends the goal until the job's end wakes the agent", POSIX, async (t) => {
  covers(t, "goal-mode#wait-suspends", "goal-mode.goalWaits:on");
  const { h } = await withGoal(t, {
    tools: ["bash", "job_output"],
    options: { goalMaxRounds: 2, goalWaits: true },
    script: [call("bash", { description: "Build", command: "sleep 0.5; echo built", run_in_background: true }), say("Waiting for the build."), say("The build finished."), say("Round two.")],
  });
  await h.seen("notice", (event) => event.feature === "goal-mode" && /waiting/.test(event.text));
  await h.requested(5);
  const [, , , wake, round] = h.requests();
  assert.doesNotMatch(userTexts(wake), /Round: 2\/2/);
  assert.match(userTexts(round), /Round: 2\/2/);
});

test("with waits off, a round that starts a background job is progress, and the next round follows", POSIX, async (t) => {
  covers(t, "goal-mode.goalWaits:off");
  const { h } = await withGoal(t, {
    tools: ["bash", "job_output"],
    options: { goalMaxRounds: 2, goalWaits: false },
    script: [call("bash", { description: "Build", command: "sleep 5", run_in_background: true }), say("Started."), say("Round two.")],
  });
  await h.requested(4);
  assert.match(userTexts(h.requests()[3]), /Round: 2\/2/);
  assert.equal(h.eventsOf("notice").filter((event) => event.feature === "goal-mode").length, 0);
});

test("while a goal is active, ask_user_question is refused with Kilo Code's reason", async (t) => {
  covers(t, "goal-mode#questions-blocked");
  const { h } = await withGoal(t, {
    features: ["goal-mode", "user-questions"],
    tools: ["ask_user_question"],
    client: { questions: true },
    answer: () => ({ answers: [] }),
    options: { goalMaxRounds: 1 },
    script: [call("ask_user_question", { questions: [{ id: "q", question: "Which colour?" }] }), say("I chose blue.")],
  });
  await turnsEnded(h, 2);
  assert.match(toolResults(h.requests()[2]).at(-1).text, /The question tool is unavailable during active goal execution, including delegated work\./);
  assert.equal(h.eventsOf("interaction").length, 0);
});

test("a subagent's update_goal complete fails, and the lead's goal stays active", async (t) => {
  covers(t, "tool.update_goal:boundary", "goal-mode#child-report-refused");
  const { h } = await withGoal(t, {
    features: ["goal-mode", "agent-definition", "subagents", "agent-messaging"],
    agents: [{ tools: ["subagent"] }, { id: "coder", tools: ["update_goal"] }],
    swarm: { subagents: { enabled: true, agentIds: ["coder"], parallel: 1, serial: 4, stopOthers: false } },
    agentOptions: { coder: { "goal-mode": { goals: true } } },
    options: { goalMaxRounds: 1 },
    script: {
      lead: [say("Hello."), call("subagent", { description: "report", prompt: "Report the goal complete.", agent: "coder" }), say("Round done.")],
      coder: [(request) => call("update_goal", { goal_id: "goal-unknown", revision: 1, action: "complete" }), say("I could not.")],
    },
  });
  await h.requested(2, "coder");
  assert.match(toolResults(h.requests("coder")[1]).at(-1).text, /complete and blocked require a direct human turn or the current goal round/);
  await turnsEnded(h, 2);
  assert.notEqual((await goalOf(h)).phase, "complete");
});

test("in a continued session the goal starts no round until the client resumes it", async (t) => {
  covers(t, "goal-mode#resume-disarmed", "goal-mode.goalRoundDelaySeconds:max");
  // The first node holds round one at its 600-second delay and closes; the session continues without the delay.
  const { h } = await withGoal(t, { options: { goalRoundDelaySeconds: 600, goalMaxRounds: 1 }, script: [say("Round one.")] });
  const session = h.node.session;
  await h.node.close();
  const definition = { ...h.definition, options: { ...h.definition.options, "goal-mode": { ...h.definition.options["goal-mode"], goalRoundDelaySeconds: 0 } } };
  h.node = await h.open({ session, definition });
  await quiet();
  assert.equal(h.requests().length, 1);
  const goal = await goalOf(h);
  assert.deepEqual([goal.phase, goal.activation], ["active", "disarmed"]);
  const resumed = await h.node.command("goal", { session, action: "resume" });
  assert.match(resumed.text, /^Goal resumed/);
  await h.requested(2);
  assert.match(userTexts(h.requests()[1]), /Round: 1\/1/);
});

test("a message the user sends during a round is taken up, and the goal stays active afterwards", async (t) => {
  covers(t, "goal-mode#human-during-round");
  const { promise: sent, resolve } = Promise.withResolvers();
  const { h } = await withGoal(t, {
    options: { goalMaxRounds: 2 },
    script: [say("Round one.", { until: () => sent }), say("Here is the answer."), say("Round two.")],
  });
  await h.requested(2);
  const answering = h.send("What is the status?");
  resolve();
  await answering;
  await h.requested(4);
  assert.match(userTexts(h.requests()[2]), /What is the status\?/);
  assert.match(userTexts(h.requests()[3]), /Round: 2\/2/);
});

test("two agents of one harness differ in goals: only the one with them is offered the goal tools", async (t) => {
  covers(t, "goal-mode.goals:per-agent");
  const h = await harness(t, {
    features: ["goal-mode"],
    agents: [{ tools: ["get_goal"] }, { id: "helper", tools: ["get_goal"] }],
    options: { "goal-mode": { goals: false } },
    agentOptions: { lead: { "goal-mode": { goals: true } } },
    script: [say("Hi.")],
  });
  assert.deepEqual(h.node.notes, ["The tool get_goal is not offered to Helper: the harness does not let it hold goals (goals is off)."]);
  await h.send("Hi.");
  assert.deepEqual(toolNames(h.requests()[0]), ["get_goal"]);
});
