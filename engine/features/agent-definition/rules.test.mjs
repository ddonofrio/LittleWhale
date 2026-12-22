import assert from "node:assert/strict";
import { test } from "node:test";
import feature, { leadModeNote } from "./feature.mjs";
import { foldLaunched, foldModelChoice, RECORD } from "./plugin.mjs";
import {
  agentCode,
  agentCodes,
  agentRecords,
  INVALID_NAME_TEXT,
  instanceName,
  leadEntry,
  modelChoices,
  nameTakenText,
  rootsToStart,
  swarmRefusal,
  swarmTools,
  swarmsOf,
} from "./rules.mjs";
import { problemsOfFeature } from "../../definition/options.mjs";

const model = (modelId, extra = {}) => ({ providerId: "p", modelId, ...extra });
const agent = (id, extra = {}) => ({ id, name: id.toUpperCase(), prompt: "", tools: [], models: [model(`${id}-m`)], ...extra });
const swarm = (id, members, extra = {}) => ({
  id,
  name: id,
  agents: members.map(([agentId, startOnLaunch]) => ({ agentId, startOnLaunch })),
  subagents: { enabled: false, agentIds: [], parallel: 1, serial: 4, stopOthers: false },
  messaging: true,
  switchModel: true,
  switchEffort: true,
  ...extra,
});

test("the feature declares valid options with every preset", () => {
  assert.deepEqual(problemsOfFeature(feature), []);
});

test("an agent's code is its name in lower case, accents dropped, other characters hyphens, starting with a letter, at most 26 characters", () => {
  assert.equal(agentCode("Coder"), "coder");
  assert.equal(agentCode("code_reviewer 2"), "code-reviewer-2");
  assert.equal(agentCode("Explore (Kilo Code)"), "explore-kilo-code");
  assert.equal(agentCode("Médico"), "medico");
  assert.equal(agentCode("9lives"), "a-9lives");
  assert.equal(agentCode("x".repeat(40)).length, 26);
  assert.equal(agentCode("--"), "agent");
});

test("agents get codes unique in the definition: a repeated code takes the next free number, within 26 characters", () => {
  const agents = [
    { id: "1e0a2100-0000-4000-8000-000000000006", name: "Coder" },
    { id: "1e0a2100-0000-4000-8000-000000000007", name: "coder" },
    { id: "c", name: "Coder 2" },
    { id: "d", name: "¡¡¡" },
    { id: "e", name: "x".repeat(40) },
    { id: "f", name: "x".repeat(30) },
  ];
  const codes = agentCodes(agents);
  assert.deepEqual([...codes.values()], ["coder", "coder-3", "coder-2", "agent", "x".repeat(26), `${"x".repeat(24)}-2`]);
  assert.equal(codes.get("1e0a2100-0000-4000-8000-000000000007"), "coder-3");
});

test("an instance is named the agent's code and the next free number, or the name asked for", () => {
  assert.deepEqual(instanceName("coder", []), { ok: true, name: "coder-1" });
  assert.deepEqual(instanceName("coder", ["coder-1", "coder-3"]), { ok: true, name: "coder-2" });
  assert.deepEqual(instanceName("coder", [], "fixer"), { ok: true, name: "fixer" });
  assert.deepEqual(instanceName("coder", [], "Fixer"), { ok: false, code: "INVALID_NAME", message: INVALID_NAME_TEXT });
  assert.deepEqual(instanceName("coder", [], "lead"), { ok: false, code: "INVALID_NAME", message: INVALID_NAME_TEXT });
  assert.deepEqual(instanceName("coder", ["fixer"], "fixer"), { ok: false, code: "NAME_TAKEN", message: nameTakenText("fixer") });
  assert.equal(instanceName("c".repeat(26), []).name.length, 28);
});

test("model choices are unique, carry their route, map effort none to off, and skip providers without a route", () => {
  const choices = modelChoices({ models: [model("m", { effort: "none" }), { providerId: "q", modelId: "m", name: "M on Q" }, { providerId: "gone", modelId: "x" }] }, { p: "lw-p", q: "lw-q" });
  assert.deepEqual(choices, [
    { id: "m", name: "m", providerId: "p", provider: "lw-p", model: "m", effort: "off" },
    { id: "m@lw-q", name: "M on Q", providerId: "q", provider: "lw-q", model: "m", effort: null },
  ]);
});

test("agent records give the preset, code, description for other agents, mode, and models", () => {
  const definition = { agents: [agent("Coder", { description: "For people", toolDescription: "Writes code." })] };
  const records = agentRecords(definition, { p: "lw-p" }, () => "all");
  assert.equal(records.Coder.preset, "lw-Coder");
  assert.equal(records.Coder.code, "coder");
  const twins = agentRecords({ agents: [agent("a", { name: "Kilo" }), agent("b", { name: "Kilo" })] }, {}, () => "all");
  assert.deepEqual([twins.a.code, twins.b.code], ["kilo", "kilo-2"]);
  assert.equal(records.Coder.description, "Writes code.");
  assert.equal(records.Coder.models[0].provider, "lw-p");
});

test("the lead is the first agent marked to start that has a model, in swarm order", () => {
  const definition = { agents: [agent("a", { models: [] }), agent("b"), agent("c")], swarms: [swarm("s1", [["a", true], ["c", false]]), swarm("s2", [["b", true]])] };
  assert.deepEqual(leadEntry(definition), { agentId: "b", swarmId: "s2" });
  assert.equal(leadEntry({ agents: [], swarms: [] }), null);
});

test("under all-marked, every other marked agent of every swarm starts; under first, none; subagent-mode agents never", () => {
  const definition = { agents: [agent("a"), agent("b"), agent("c"), agent("d")], swarms: [swarm("s1", [["a", true], ["b", true], ["c", false]]), swarm("s2", [["d", true], ["a", true]])] };
  const modeOf = (id) => (id === "d" ? "subagent" : "all");
  assert.deepEqual(rootsToStart(definition, { startAgents: "all-marked", modeOf }), [{ agentId: "b", swarmId: "s1" }, { agentId: "a", swarmId: "s2" }]);
  assert.deepEqual(rootsToStart(definition, { startAgents: "first", modeOf }), []);
});

test("a swarm's capabilities decide the agents family's tools, as web/public/swarm.js required them", () => {
  const two = agent("a", { models: [model("x"), model("y")] });
  const all = swarm("s", [["a", true]], { subagents: { enabled: true, agentIds: ["a"], parallel: 1, serial: 4, stopOthers: false } });
  assert.deepEqual(swarmTools(all, two), ["list_agents", "set_model", "set_reasoning_effort", "subagent", "subagent_fork", "list_subagent_models", "wait_agent", "interrupt_agent", "send_message", "structured_output"]);
  assert.ok(swarmTools(all, { ...two, launches: ["a"] }).includes("subagent"));
  assert.ok(!swarmTools(all, { ...two, launches: ["b"] }).includes("subagent"), "an agent that may launch none of the swarm's is not given the launch");
  const none = swarm("s", [["a", true]], { messaging: false, switchModel: false, switchEffort: false });
  assert.deepEqual(swarmTools(none, two), ["list_agents", "structured_output"]);
  assert.deepEqual(swarmTools(swarm("s", [["a", true]]), agent("a")), ["list_agents", "set_reasoning_effort", "wait_agent", "send_message", "structured_output"]);
});

test("a tool is refused with its swarm's reason unless one of the agent's swarms allows it", () => {
  const a = agent("a");
  const definition = { agents: [a, agent("b")], swarms: [swarm("s1", [["a", true]], { messaging: false }), swarm("s2", [["a", false]])] };
  assert.equal(swarmRefusal("send_message", definition, a), null);
  assert.equal(swarmRefusal("subagent", definition, a), "its swarm does not let agents launch subagents");
  assert.equal(swarmRefusal("set_model", definition, a), "its swarm does not let agents switch their own model, or it has only one model");
  assert.equal(swarmRefusal("list_agents", definition, agent("b")), "it is in no swarm");
  assert.equal(swarmRefusal("structured_output", definition, agent("b")), null);
  assert.deepEqual(swarmsOf(definition, "a").map((item) => item.id), ["s1", "s2"]);
});

test("the model choice a session records last wins, and other records leave it", () => {
  const record = (selection) => ({ type: RECORD, data: { kind: "model-choice", selection } });
  let state = foldModelChoice(null, record({ provider: "p", model: "a" }));
  state = foldModelChoice(state, { type: "plugin:other", data: {} });
  state = foldModelChoice(state, null);
  assert.deepEqual(state, { provider: "p", model: "a" });
  assert.deepEqual(foldModelChoice(state, record({ provider: "p", model: "b", reasoningEffort: "high" })), { provider: "p", model: "b", reasoningEffort: "high" });
  assert.deepEqual(foldModelChoice(state, record({ provider: 1 })), state);
});

test("the launches a log records before a branch's fork are marked inherited, and those after are not", () => {
  const launched = (session) => ({ type: RECORD, data: { kind: "launched", instance: { session, name: session } } });
  const inheritedEnd = { type: "session/end-seed", data: { inherited: true } };
  let state = foldLaunched([], launched("a"), { type: RECORD });
  state = foldLaunched(state, null, inheritedEnd);
  state = foldLaunched(state, launched("b"), { type: RECORD });
  assert.deepEqual(state, [{ session: "a", name: "a", inherited: true }, { session: "b", name: "b" }]);
  // A branch of a branch: everything before its own fork is inherited.
  assert.deepEqual(foldLaunched(state, null, inheritedEnd).map((item) => item.inherited), [true, true]);
  // A continued session's marker is not a fork's: its launches stay its own.
  assert.deepEqual(foldLaunched(state, null, { type: "session/end-seed", data: {} }), state);
});

test("compile gives one root row with agents, swarms, lead, and the roots to start, and a note for a subagent-mode lead", () => {
  const definition = { agents: [agent("a"), agent("b")], swarms: [swarm("s", [["a", true], ["b", true]])], options: {} };
  const options = { startAgents: "all-marked" };
  const out = feature.compile({ definition, options, optionsFor: (item) => ({ agentMode: item.id === "a" ? "subagent" : "all" }), paths: { environment: "/env" }, routes: { p: "lw-p" } });
  const config = out.root[0].config;
  assert.deepEqual(config.lead, { agentId: "a", swarmId: "s" });
  assert.deepEqual(config.roots, [{ agentId: "b", swarmId: "s" }]);
  assert.equal(config.environment, "/env");
  assert.deepEqual(out.notes, [leadModeNote("A")]);
});
