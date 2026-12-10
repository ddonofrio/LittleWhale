import assert from "node:assert/strict";
import { test } from "node:test";
import { problemsOfFeature } from "../../definition/options.mjs";
import feature, { goalsOf, UNLIMITED_ROUNDS } from "./feature.mjs";
import { afterRound, armsWait, renderGoal, roundOutcome, runGoalCommand } from "./rules.mjs";

test("the goal-mode feature is a sound declaration", () => {
  assert.deepEqual(problemsOfFeature(feature), []);
});

test("compile mounts nothing without goals, and the driver, the plugin, and the round cap with them", () => {
  const definition = { agents: [{ id: "lead" }] };
  assert.deepEqual(feature.compile({ definition, options: { goals: false }, optionsFor: () => ({ goals: false }) }), {});
  const options = { goals: true, goalMaxRounds: null, goalStallRounds: 2, goalRoundDelaySeconds: 5, goalWaits: true };
  const out = feature.compile({ definition, options, optionsFor: () => options });
  assert.deepEqual(out.patch, [{ id: "goal", config: { defaultMaxGoalRounds: UNLIMITED_ROUNDS } }]);
  assert.deepEqual(out.root.map((row) => row.id), ["lw-goal-round-driver", "littlewhale-goal-mode"]);
  assert.deepEqual({ ...out.root[1].config, table: undefined }, { table: undefined, stallRounds: 2, delaySeconds: 5, waits: true });
});

test("an agent's own goals value wins over the harness's", () => {
  assert.equal(goalsOf({ agentOptions: { lead: { "goal-mode": { goals: true } } } }, { id: "lead" }, {}), true);
  assert.equal(goalsOf({}, { id: "lead" }, { "goal-mode": { goals: true } }), true);
  assert.equal(goalsOf({}, { id: "lead" }, {}), false);
});

test("a wait is a schedule for this session or a job started in the background", () => {
  assert.equal(armsWait("schedule_create", { target: "this_session" }), true);
  assert.equal(armsWait("schedule_create", {}), true);
  assert.equal(armsWait("schedule_create", { target: "new" }), false);
  assert.equal(armsWait("bash", { command: "make", run_in_background: true }), true);
  assert.equal(armsWait("bash", { command: "make" }), false);
  assert.equal(armsWait("read", { run_in_background: true }), false);
});

test("a round is progress, a wait, or a stall by its successful calls", () => {
  const call = (tool, ok, wait = false) => ({ tool, ok, wait });
  assert.equal(roundOutcome([call("write", true)], { waits: true }), "progress");
  assert.equal(roundOutcome([call("bash", true, true)], { waits: true }), "wait");
  assert.equal(roundOutcome([call("bash", true, true)], { waits: false }), "progress");
  assert.equal(roundOutcome([call("bash", true, true), call("write", true)], { waits: true }), "progress");
  assert.equal(roundOutcome([call("get_goal", true), call("write", false)], { waits: true }), "stall");
  assert.equal(roundOutcome([], { waits: true }), "stall");
});

test("stalls count up to the limit, and progress or a wait resets them", () => {
  assert.deepEqual(afterRound(0, "stall", 2), { stalls: 1, pause: false });
  assert.deepEqual(afterRound(1, "stall", 2), { stalls: 2, pause: true });
  assert.deepEqual(afterRound(1, "progress", 2), { stalls: 0, pause: false });
  assert.deepEqual(afterRound(1, "wait", 2), { stalls: 0, pause: false });
  assert.deepEqual(afterRound(9, "stall", null), { stalls: 10, pause: false });
});

/** A fake goal service bound to one agent. */
function fakeGoals(initial) {
  let goal = initial;
  const next = (fields) => (goal = { ...goal, revision: goal.revision + 1, ...fields });
  return {
    get: () => goal,
    create: ({ objective }) => (goal = { id: "goal-1", revision: 1, objective, phase: "active", roundsStarted: 0, maxGoalRounds: 20, activation: "armed" }),
    edit: (_ref, { objective }) => next({ objective }),
    pause: () => next({ phase: "paused", activation: "disarmed" }),
    resume: () => next({ phase: "active", activation: "armed" }),
    clear: () => (goal = undefined),
  };
}

test("the goal command creates, shows, pauses, resumes, and clears with DeepSeek Harness's texts", () => {
  const goals = fakeGoals(undefined);
  assert.match(runGoalCommand(goals, {}).text, /^No goal is currently set\./);
  const created = runGoalCommand(goals, { action: "create", objective: "Ship it" });
  assert.equal(created.ok, true);
  assert.equal(created.text, "Goal created\nStatus: active\nObjective: Ship it\nRounds: 0/20\nActivation: armed\n\nCommands: edit, pause, clear");
  assert.equal(created.goal.objective, "Ship it");
  assert.match(runGoalCommand(goals, { action: "create", objective: "Again" }).text, /^A goal is already active\./);
  assert.match(runGoalCommand(goals, { action: "pause" }).text, /^Goal paused\nStatus: paused/);
  assert.match(runGoalCommand(goals, { action: "resume" }).text, /^Goal resumed\nStatus: active/);
  assert.deepEqual(runGoalCommand(goals, { action: "clear" }), { ok: true, text: "Goal cleared.", goal: null });
  assert.equal(runGoalCommand(goals, { action: "pause" }).ok, false);
  assert.equal(runGoalCommand(goals, { action: "jump" }).ok, false);
});

test("a blocked goal shows its blocker", () => {
  const text = renderGoal("Goal", { phase: "blocked", objective: "O", roundsStarted: 3, maxGoalRounds: 3, activation: "disarmed", blockedReason: { code: "round-limit", message: "Limit." } });
  assert.match(text, /\nBlocker: round-limit: Limit\.\n/);
});
