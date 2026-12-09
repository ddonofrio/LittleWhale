// The rules the harness applies while a swarm runs: instance names, launch limits, who may stop whom, and
// whether another agent's context fits.
import assert from "node:assert/strict";
import { test } from "node:test";
import { admitLaunch, canStop, instanceName, planContextLoad } from "../swarm-harness.mjs";
import { normalizeSwarm } from "../public/swarm.js";

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const swarm = (subagents = {}) => normalizeSwarm({ agents: [{ agentId: A }, { agentId: B }], subagents: { enabled: true, agentIds: [A], ...subagents } });

test("an instance takes its agent's code and the next free number", () => {
  assert.deepEqual(instanceName("coder", []), { ok: true, name: "coder-1" });
  assert.deepEqual(instanceName("coder", ["coder-1", "coder-3"]), { ok: true, name: "coder-2" });
});

test("an instance may be named, with a name no other instance has", () => {
  assert.deepEqual(instanceName("coder", ["coder-1"], "parser-fix"), { ok: true, name: "parser-fix" });
  assert.equal(instanceName("coder", ["parser-fix"], "parser-fix").code, "NAME_TAKEN");
  for (const bad of ["Parser", "1st", "a b", "x".repeat(33), "lead", "-a"]) assert.equal(instanceName("coder", [], bad).code, "INVALID_NAME", bad);
});

test("a launch is admitted within the limits", () => {
  assert.deepEqual(admitLaunch(swarm(), { agentId: A, running: 0, launched: 0 }), { ok: true });
  assert.deepEqual(admitLaunch(swarm({ parallel: 2 }), { agentId: A, running: 1, launched: 3 }), { ok: true });
});

test("a swarm without subagents launches none", () => {
  assert.equal(admitLaunch(swarm({ enabled: false }), { agentId: A, running: 0, launched: 0 }).code, "SUBAGENTS_DISABLED");
});

test("only the agents chosen for launching are launched", () => {
  assert.equal(admitLaunch(swarm(), { agentId: B, running: 0, launched: 0 }).code, "AGENT_NOT_LAUNCHABLE");
});

test("no more subagents run at once than the swarm allows", () => {
  const refused = admitLaunch(swarm(), { agentId: A, running: 1, launched: 1 });
  assert.equal(refused.ok, false);
  assert.equal(refused.code, "PARALLEL_LIMIT");
  assert.match(refused.message, /1 subagent at a time/);
});

test("the fifth subagent in a row is refused by default", () => {
  assert.deepEqual(admitLaunch(swarm(), { agentId: A, running: 0, launched: 3 }), { ok: true });
  const refused = admitLaunch(swarm(), { agentId: A, running: 0, launched: 4 });
  assert.equal(refused.code, "SERIAL_LIMIT");
  assert.match(refused.message, /4 subagents/);
});

test("an agent stops the subagents it launched, and others' only when the swarm allows", () => {
  const child = { name: "coder-1", launchedBy: "lead" };
  assert.equal(canStop(swarm(), "lead", child), true);
  assert.equal(canStop(swarm(), "coder-2", child), false);
  assert.equal(canStop(swarm({ stopOthers: true }), "coder-2", child), true);
  // Never itself, and never an agent the swarm started.
  assert.equal(canStop(swarm({ stopOthers: true }), "coder-1", child), false);
  assert.equal(canStop(swarm({ stopOthers: true }), "coder-1", { name: "lead", launchedBy: null }), false);
});

test("a context that fits is loaded as it is", () => {
  assert.deepEqual(planContextLoad({ incoming: 30_000, used: 50_000, compacted: 8_000, window: 100_000, reserve: 10_000 }), { action: "load" });
});

test("a context that fits only after compacting the reader compacts first", () => {
  assert.deepEqual(planContextLoad({ incoming: 60_000, used: 50_000, compacted: 8_000, window: 100_000, reserve: 10_000 }), { action: "compact-then-load" });
});

test("a context that would not fit even then fails without compacting", () => {
  const plan = planContextLoad({ incoming: 90_000, used: 50_000, compacted: 8_000, window: 100_000, reserve: 10_000 });
  assert.equal(plan.action, "fail");
  assert.equal(plan.code, "CONTEXT_TOO_LARGE");
  assert.match(plan.message, /90000 tokens/);
  assert.match(plan.message, /82000/);
});
