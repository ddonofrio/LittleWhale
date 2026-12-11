import assert from "node:assert/strict";
import { test } from "node:test";
import { buildDefinition, scriptedModels, SCRIPTED_LIMITS, toolResultText } from "./harness.mjs";
import { checkDefinition } from "../definition/check.mjs";
import { features } from "../features/index.mjs";
import { families } from "../tools/index.mjs";

const PROVIDER = { id: "scripted", kind: "custom", api: "openai", baseURL: "http://127.0.0.1:1/v1" };

test("an empty spec builds one lead agent on its own scripted model, starting on launch", () => {
  const definition = buildDefinition({}, PROVIDER);
  assert.deepEqual(definition.agents, [{ id: "lead", name: "Lead", prompt: "You are lead.", tools: [], models: [{ providerId: "scripted", modelId: "lead", ...SCRIPTED_LIMITS }] }]);
  assert.deepEqual(definition.swarms, [{ id: "main", name: "Main", agents: [{ agentId: "lead", startOnLaunch: true }] }]);
  assert.deepEqual(definition.providers, [PROVIDER]);
});

test("a spec's services run on the harness's provider, each with the model named by its id unless it names one", () => {
  const definition = buildDefinition({ services: { embeddings: {}, image: { modelId: "painter", size: "1024x1024" } } }, PROVIDER);
  assert.deepEqual(definition.services, { embeddings: { providerId: "scripted", modelId: "embeddings" }, image: { providerId: "scripted", modelId: "painter", size: "1024x1024" } });
  assert.equal("services" in buildDefinition({}, PROVIDER), false);
  assert.equal(checkDefinition(definition).problems.filter((problem) => problem.path.startsWith("services")).length, 0);
});

test("later agents get ids by position, and only the first starts on launch", () => {
  const definition = buildDefinition({ agents: [{ tools: ["read"] }, {}, { id: "critic" }] }, PROVIDER);
  assert.deepEqual(definition.agents.map((agent) => agent.id), ["lead", "agent-2", "critic"]);
  assert.deepEqual(definition.swarms[0].agents.map((member) => member.startOnLaunch), [true, false, false]);
  assert.deepEqual(definition.agents[0].tools, ["read"]);
  assert.equal(definition.agents[2].models[0].modelId, "critic");
});

test("an agent's input sets its model's inputs, and its own models replace the scripted one", () => {
  const definition = buildDefinition({ agents: [{ input: ["text", "image"] }, { models: [{ providerId: "scripted", modelId: "other" }] }] }, PROVIDER);
  assert.deepEqual(definition.agents[0].models[0].input, ["text", "image"]);
  assert.equal("input" in definition.agents[0], false);
  assert.deepEqual(definition.agents[1].models, [{ providerId: "scripted", modelId: "other" }]);
});

test("the spec's preset, options, agent options, and swarm fields pass through", () => {
  const definition = buildDefinition({ preset: "kilo", options: { environment: { outside: "refuse" } }, agentOptions: { lead: {} }, swarm: { name: "Crew" } }, PROVIDER);
  assert.equal(definition.preset, "kilo");
  assert.deepEqual(definition.options, { environment: { outside: "refuse" } });
  assert.deepEqual(definition.agentOptions, { lead: {} });
  assert.equal(definition.swarms[0].name, "Crew");
});

test("a built definition passes the definition check", () => {
  const definition = buildDefinition({ agents: [{ tools: ["read", "write"] }, { tools: ["ask_user_question"] }] }, PROVIDER);
  assert.deepEqual(checkDefinition(definition, { features, families }).problems, []);
});

test("one script is the first agent's; an object gives each agent its own", () => {
  assert.deepEqual(scriptedModels({ script: ["a"] }, ["lead", "helper"]), { lead: { ...SCRIPTED_LIMITS, script: ["a"] }, helper: { ...SCRIPTED_LIMITS, script: [] } });
  assert.deepEqual(scriptedModels({ script: { helper: ["b"] } }, ["lead", "helper"]).helper.script, ["b"]);
});

test("a tool result's text is the text parts of its message", () => {
  assert.equal(toolResultText({ message: { content: [{ type: "text", text: "a" }, { type: "image" }, { type: "text", text: "b" }] } }), "ab");
  assert.equal(toolResultText(undefined), "");
});

test("the spec's swarms replace the one swarm holding every agent", () => {
  const swarms = [{ id: "a", agents: [{ agentId: "lead", startOnLaunch: true }] }, { id: "b", agents: [{ agentId: "agent-2", startOnLaunch: true }] }];
  const definition = buildDefinition({ agents: [{}, {}], swarms }, PROVIDER);
  assert.deepEqual(definition.swarms, swarms);
});
