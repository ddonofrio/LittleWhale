import assert from "node:assert/strict";
import { test } from "node:test";
import feature from "./feature.mjs";
import { agentListText, ANSWER_CHARS, canStop, cannotStopText, clip, deliveredText, describeInstance, messageHeader, steerNotice, STEER_PREFIX, unknownAgentText, waitTimeout, WAIT_DEFAULT_MS, WAIT_MAX_MS, WAIT_MIN_MS } from "./rules.mjs";
import { problemsOfFeature } from "../../definition/options.mjs";

test("the feature declares valid options with every preset", () => {
  assert.deepEqual(problemsOfFeature(feature), []);
});

test("an agent stops its own subagents, others' only with stopOthers, and never itself or a root agent", () => {
  const lead = { name: "lead" };
  const own = { name: "coder-1", launchedBy: "lead" };
  const others = { name: "coder-2", launchedBy: "coder-1" };
  const root = { name: "critic-1", launchedBy: null };
  assert.equal(canStop(lead, own, { stopOthers: false }), true);
  assert.equal(canStop(lead, others, { stopOthers: false }), false);
  assert.equal(canStop(lead, others, { stopOthers: true }), true);
  assert.equal(canStop(lead, root, { stopOthers: true }), false);
  assert.equal(canStop(own, own, { stopOthers: true }), false);
  assert.match(cannotStopText("critic-1", true), /started with its swarm; no agent may stop it/);
  assert.match(cannotStopText("coder-2", false), /you may stop only the subagents you launched/);
});

test("the messaging texts name the agent and point to list_agents", () => {
  assert.equal(unknownAgentText("ghost"), "No agent is named ghost. Call list_agents for the names of the agents you can reach.");
  assert.match(deliveredText("coder-1", "running"), /at its next step/);
  assert.match(deliveredText("coder-1", "idle"), /starts working on the message now/);
  assert.equal(messageHeader("lead"), "Agent lead sent a message: ");
  assert.equal(steerNotice("coder-1", "Stop."), `coder-1: ${STEER_PREFIX}Stop.`);
});

test("wait_agent's timeout is clamped into DeepSeek Harness's bounds", () => {
  assert.equal(waitTimeout(undefined), WAIT_DEFAULT_MS);
  assert.equal(waitTimeout(1), WAIT_MIN_MS);
  assert.equal(waitTimeout(1e12), WAIT_MAX_MS);
  assert.equal(waitTimeout(12_345.6), 12_346);
});

test("list_agents describes each instance on its own lines, with a long answer cut", () => {
  const long = "x".repeat(ANSWER_CHARS + 5);
  assert.equal(clip(long), `${"x".repeat(ANSWER_CHARS)}\n[… 5 more characters]`);
  assert.equal(
    describeInstance({ name: "coder-1", agentName: "Coder", status: "idle", launchedBy: "lead", label: "fix it", answer: "Fixed.\nAll good.", self: false }),
    "coder-1: Coder, idle, launched by lead\n  task: fix it\n  last answer: Fixed.\n  All good.",
  );
  assert.equal(agentListText([{ name: "lead", agentName: "Lead", status: "running", launchedBy: null, label: null, self: true }]), "lead (you): Lead, running, started with its swarm");
  assert.equal(agentListText([]), "No agents are running.");
});

test("compile gives the messaging service its option", () => {
  assert.deepEqual(feature.compile({ options: { notifyParentOfUserSteer: true } }).root[0].config, { notifyParentOfUserSteer: true });
});
