// The swarm definition: what a saved swarm holds, which tools it needs of its agents, and what agents may launch.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  MEMORY_TYPES,
  TOOLS,
  agentCodes,
  canSetEffort,
  canSwitchModel,
  hasAccess,
  launchableAgents,
  launchChoices,
  launchIds,
  missingTools,
  normalizeSwarm,
  requiredTools,
  withLaunch,
} from "../public/swarm.js";

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const C = "33333333-3333-4333-8333-333333333333";
const NONE = { fullContext: "none", compactedContext: "none", dialogue: "none", episodic: "none", plans: "none" };
const agent = (id, name, extra = {}) => ({ id, name, description: `${name} for people`, toolDescription: "", models: [{ providerId: A, modelId: "m1" }], prompts: [], tools: [], ...extra });

test("a swarm of one agent takes the defaults", () => {
  const swarm = normalizeSwarm({ name: " LittleWhale ", agents: [{ agentId: A }] });
  assert.deepEqual(swarm, {
    name: "LittleWhale",
    agents: [{ agentId: A, startOnLaunch: true, memory: { fullContext: "readwrite", compactedContext: "readwrite", dialogue: "read", episodic: "readwrite", plans: "readwrite" } }],
    switchModel: true,
    switchEffort: true,
    subagents: { enabled: false, agentIds: [A], parallel: 1, serial: 4, stopOthers: false },
    messaging: true,
  });
});

test("a swarm without a name or agents is still a swarm", () => {
  const swarm = normalizeSwarm({});
  assert.equal(swarm.name, "New Swarm");
  assert.deepEqual(swarm.agents, []);
  assert.deepEqual(swarm.subagents.agentIds, []);
});

test("the only agent of a swarm always starts with it", () => {
  const swarm = normalizeSwarm({ agents: [{ agentId: A, startOnLaunch: false }] });
  assert.equal(swarm.agents[0].startOnLaunch, true);
});

test("among several agents at least one starts with the swarm", () => {
  const none = normalizeSwarm({ agents: [{ agentId: A, startOnLaunch: false }, { agentId: B, startOnLaunch: false }] });
  assert.deepEqual(none.agents.map((a) => a.startOnLaunch), [true, false]);
  const second = normalizeSwarm({ agents: [{ agentId: A, startOnLaunch: false }, { agentId: B, startOnLaunch: true }] });
  assert.deepEqual(second.agents.map((a) => a.startOnLaunch), [false, true]);
  const fresh = normalizeSwarm({ agents: [{ agentId: A }, { agentId: B }] });
  assert.deepEqual(fresh.agents.map((a) => a.startOnLaunch), [true, false]);
});

test("agents repeat once, and unknown agents are dropped when the known ones are given", () => {
  const swarm = normalizeSwarm({ agents: [{ agentId: A }, { agentId: A }, { agentId: C }], subagents: { enabled: true, agentIds: [C, A] } }, new Set([A, B]));
  assert.deepEqual(swarm.agents.map((a) => a.agentId), [A]);
  assert.deepEqual(swarm.subagents.agentIds, [A]);
});

test("launchable agents are agents of the swarm, at least one: the first by default", () => {
  const swarm = normalizeSwarm({ agents: [{ agentId: A }, { agentId: B }], subagents: { enabled: true, agentIds: [C] } });
  assert.deepEqual(swarm.subagents.agentIds, [A]);
  const both = normalizeSwarm({ agents: [{ agentId: A }, { agentId: B }], subagents: { enabled: true, agentIds: [B, A, B] } });
  assert.deepEqual(both.subagents.agentIds, [B, A]);
});

test("memory access is none, read, write, or readwrite; the dialogue is only read", () => {
  const swarm = normalizeSwarm({ agents: [{ agentId: A, memory: { fullContext: "none", episodic: "write", dialogue: "none", plans: "read" } }] });
  // A memory the swarm does not mention takes the most access there is; one set to none stays so.
  assert.deepEqual(swarm.agents[0].memory, { fullContext: "none", compactedContext: "readwrite", dialogue: "none", episodic: "write", plans: "read" });
  assert.equal(normalizeSwarm({ agents: [{ agentId: A, memory: { dialogue: "write" } }] }), null);
  assert.equal(normalizeSwarm({ agents: [{ agentId: A, memory: { plans: "list" } }] }), null);
  assert.deepEqual(MEMORY_TYPES.map((type) => type.id), ["fullContext", "compactedContext", "dialogue", "episodic", "plans"]);
});

test("a swarm may launch subagents with no limit in all, saved as null; at the same time always has a number", () => {
  assert.equal(normalizeSwarm({ agents: [{ agentId: A }], subagents: { serial: null } }).subagents.serial, null);
  assert.equal(normalizeSwarm({ agents: [{ agentId: A }], subagents: { serial: 100 } }).subagents.serial, 100);
  assert.equal(normalizeSwarm({ agents: [{ agentId: A }], subagents: { parallel: null } }), null);
});

test("malformed swarms are rejected", () => {
  for (const bad of [null, [], "x", { name: 5 }, { name: "x".repeat(81) }, { agents: {} }, { agents: [{ agentId: "nope" }] }, { switchModel: "yes" }, { messaging: 1 },
    { subagents: { parallel: 0 } }, { subagents: { parallel: 1.5 } }, { subagents: { serial: 0 } }, { subagents: { serial: 1000 } }, { subagents: { agentIds: "x" } }]) {
    assert.equal(normalizeSwarm(bad), null, JSON.stringify(bad));
  }
});

test("hasAccess reads the permission table", () => {
  const swarm = normalizeSwarm({ agents: [{ agentId: A, memory: { fullContext: "readwrite", episodic: "write", plans: "read" } }] });
  assert.equal(hasAccess(swarm, A, "fullContext", "read"), true);
  assert.equal(hasAccess(swarm, A, "fullContext", "write"), true);
  assert.equal(hasAccess(swarm, A, "episodic", "read"), false);
  assert.equal(hasAccess(swarm, A, "episodic", "write"), true);
  assert.equal(hasAccess(swarm, A, "plans", "write"), false);
  assert.equal(hasAccess(swarm, B, "plans", "read"), false);
});

test("switching models needs an agent with more than one model", () => {
  const swarm = normalizeSwarm({ agents: [{ agentId: A }, { agentId: B }] });
  const two = [{ providerId: A, modelId: "m1" }, { providerId: A, modelId: "m2" }];
  assert.equal(canSwitchModel(swarm, [agent(A, "One"), agent(B, "Two")]), false);
  assert.equal(canSwitchModel(swarm, [agent(A, "One"), agent(B, "Two", { models: two })]), true);
  assert.equal(canSwitchModel(swarm, [agent(C, "Outside", { models: two })]), false);
});

test("setting the effort needs a model with more than one level; an unknown model counts", () => {
  assert.equal(canSetEffort([]), false);
  assert.equal(canSetEffort([1, 0, 1]), false);
  assert.equal(canSetEffort([1, 3]), true);
  assert.equal(canSetEffort([1, null]), true);
});

test("every agent of a swarm needs the tool that lists its agents", () => {
  const swarm = normalizeSwarm({ agents: [{ agentId: A, memory: NONE }], switchModel: false, switchEffort: false, messaging: false });
  assert.deepEqual(requiredTools(swarm, agent(A, "One")), [TOOLS.listAgents]);
});

test("an agent with a single model gets no tool to switch models, whatever the swarm allows", () => {
  const swarm = normalizeSwarm({ agents: [{ agentId: A, memory: NONE }], switchModel: true, switchEffort: false, messaging: false });
  assert.deepEqual(requiredTools(swarm, agent(A, "One")), [TOOLS.listAgents]);
});

test("a swarm left as it comes lets its agents message each other and use every memory", () => {
  const swarm = normalizeSwarm({ agents: [{ agentId: A }], switchEffort: false });
  assert.deepEqual(requiredTools(swarm, agent(A, "One")), [
    TOOLS.listAgents, TOOLS.waitAgent, TOOLS.sendMessage,
    TOOLS.readContext, TOOLS.writeContext, TOOLS.resetContext, TOOLS.readCompactedContext, TOOLS.writeCompactedContext, TOOLS.readDialogue,
    TOOLS.memoryRead, TOOLS.memoryWrite, TOOLS.memoryDelete, TOOLS.readPlans, TOOLS.setPlan,
  ]);
});

test("each capability asks for its tools", () => {
  const swarm = normalizeSwarm({
    agents: [{ agentId: A, memory: { fullContext: "readwrite", compactedContext: "read", dialogue: "read", episodic: "readwrite", plans: "readwrite" } }, { agentId: B, memory: { ...NONE, compactedContext: "write", episodic: "read", plans: "write" } }],
    subagents: { enabled: true },
    messaging: true,
  });
  const two = [{ providerId: A, modelId: "m1" }, { providerId: A, modelId: "m2" }];
  const adds = (a) => requiredTools(swarm, a);
  assert.deepEqual(adds(agent(A, "One", { models: two })), [
    TOOLS.listAgents, TOOLS.setModel, TOOLS.setEffort, TOOLS.subagent, TOOLS.waitAgent, TOOLS.interruptAgent, TOOLS.sendMessage,
    TOOLS.readContext, TOOLS.writeContext, TOOLS.resetContext, TOOLS.readCompactedContext, TOOLS.readDialogue,
    TOOLS.memoryRead, TOOLS.memoryWrite, TOOLS.memoryDelete, TOOLS.readPlans, TOOLS.setPlan,
  ]);
  // One model: nothing to switch to. Write access to a context also brings its reset.
  assert.deepEqual(adds(agent(B, "Two")), [
    TOOLS.listAgents, TOOLS.setEffort, TOOLS.subagent, TOOLS.waitAgent, TOOLS.interruptAgent, TOOLS.sendMessage,
    TOOLS.writeCompactedContext, TOOLS.resetContext, TOOLS.memoryRead, TOOLS.setPlan,
  ]);
  // An agent known to have a single effort level gets no effort tool.
  assert.ok(!requiredTools(swarm, agent(B, "Two"), { effortAgents: new Set([A]) }).includes(TOOLS.setEffort));
});

test("each capability names its one tool, and an agent that has it needs no other", () => {
  const swarm = normalizeSwarm({ agents: [{ agentId: A, memory: { ...NONE, plans: "write" } }], subagents: { enabled: true }, switchEffort: false, messaging: false });
  const coder = agent(A, "Coder", { tools: [TOOLS.subagent, TOOLS.setPlan] });
  assert.deepEqual(missingTools(swarm, [coder]), [{ agentId: A, name: "Coder", tools: [TOOLS.listAgents, TOOLS.waitAgent, TOOLS.interruptAgent] }]);
  const full = agent(A, "Coder", { tools: [...coder.tools, TOOLS.listAgents, TOOLS.waitAgent, TOOLS.interruptAgent] });
  assert.deepEqual(missingTools(swarm, [full]), []);
  // A tool of another harness that did the same job no longer counts: the agent's paths move to the kept tool.
  const old = agent(A, "Coder", { tools: ["vendor/kilo/agents/task.json", TOOLS.setPlan, TOOLS.listAgents, TOOLS.waitAgent, TOOLS.interruptAgent] });
  assert.deepEqual(missingTools(swarm, [old]), [{ agentId: A, name: "Coder", tools: [TOOLS.subagent] }]);
});

test("missing tools skip agents the swarm does not hold", () => {
  const swarm = normalizeSwarm({ agents: [{ agentId: A }], switchEffort: false });
  assert.deepEqual(missingTools(swarm, [agent(B, "Other")]), []);
});

test("an agent that may launch none of its swarm's agents needs no launch tool", () => {
  const swarm = normalizeSwarm({ agents: [{ agentId: A }, { agentId: B }], subagents: { enabled: true, agentIds: [B] } });
  assert.ok(requiredTools(swarm, agent(A, "Any")).includes(TOOLS.subagent));
  assert.ok(requiredTools(swarm, agent(A, "Some", { launches: [B] })).includes(TOOLS.subagent));
  assert.ok(!requiredTools(swarm, agent(A, "Itself", { launches: [A] })).includes(TOOLS.subagent));
  assert.deepEqual([launchIds(swarm, {}), launchIds(swarm, { launches: [A, B] }), launchIds(swarm, { launches: [] })], [[B], [B], []]);
});

test("an agent's form offers the agents its swarms let be launched, and all ticked is any", () => {
  const swarms = [
    normalizeSwarm({ agents: [{ agentId: A }, { agentId: B }], subagents: { enabled: true, agentIds: [A, B] } }),
    normalizeSwarm({ agents: [{ agentId: A }, { agentId: C }], subagents: { enabled: true, agentIds: [C] } }),
    normalizeSwarm({ agents: [{ agentId: B }, { agentId: C }], subagents: { enabled: false, agentIds: [C] } }),
  ];
  assert.deepEqual([launchChoices(A, swarms), launchChoices(B, swarms), launchChoices(C, swarms), launchChoices("d", swarms)], [[A, B, C], [A, B], [C], []]);
  assert.deepEqual(withLaunch(null, [A, B], B, false), [A]);
  assert.deepEqual(withLaunch([A], [A, B], A, false), []);
  assert.equal(withLaunch([A], [A, B], B, true), null);
  assert.deepEqual(withLaunch([C], [A, B], A, true), [C, A], "one that is not offered now stays named");
});

test("agents get a code from their name, unique among them", () => {
  const codes = agentCodes([agent(A, "Coder (Kilo Code)"), agent(B, "coder  kilo code"), agent(C, "¡¡¡")]);
  assert.deepEqual([...codes.values()], ["coder-kilo-code", "coder-kilo-code-2", "agent"]);
  // As the engine gives them: accents dropped, a free code kept wherever it stands, at most 26 characters.
  const more = agentCodes([agent(A, "Médico"), agent(B, "medico"), agent(C, "Medico 2"), agent("d", "y".repeat(30)), agent("e", "y".repeat(40))]);
  assert.deepEqual([...more.values()], ["medico", "medico-3", "medico-2", "y".repeat(26), `${"y".repeat(24)}-2`]);
});

test("the launch tool shows each launchable agent by code with its description for tools", () => {
  const swarm = normalizeSwarm({ agents: [{ agentId: A }, { agentId: B }, { agentId: C }], subagents: { enabled: true, agentIds: [B, A] } });
  const agents = [agent(A, "Coder", { toolDescription: "Writes and fixes code." }), agent(B, "Reviewer"), agent(C, "Hidden")];
  assert.deepEqual(launchableAgents(swarm, agents), [
    { agentId: B, code: "reviewer", name: "Reviewer", description: "Reviewer for people" },
    { agentId: A, code: "coder", name: "Coder", description: "Writes and fixes code." },
  ]);
  assert.deepEqual(launchableAgents(normalizeSwarm({ agents: [{ agentId: A }] }), agents), []);
});
