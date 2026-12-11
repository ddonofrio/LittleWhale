import assert from "node:assert/strict";
import { test } from "node:test";
import { problemsOfFeature } from "../../definition/options.mjs";
import memory, { PLUGIN, ROOT_PLUGIN } from "./feature.mjs";

const paths = { environment: "/env", swarmMemory: "/engine/swarm-memory" };
const definition = {
  agents: [{ id: "lead", models: [{ providerId: "p", modelId: "m", contextWindow: 32000 }] }, { id: "coder", models: [] }],
  swarms: [{ id: "team", agents: [{ agentId: "lead", memory: { episodic: "readwrite" } }, { agentId: "coder", memory: { episodic: "none" } }] }],
  providers: [{ id: "p" }],
};

test("the memory feature is a sound declaration", () => {
  assert.deepEqual(problemsOfFeature(memory), []);
});

test("compile mounts the root row and a block in the preset of each agent whose memory is on, on its swarm", () => {
  const options = { memoryMode: "facts", memoryInjectBytes: 0, memoryScopeBytes: 2048, memoryCaptureModel: "" };
  const own = { lead: options, coder: { ...options, memoryMode: "off" } };
  const out = memory.compile({ definition, options, optionsFor: (agent) => own[agent.id], paths, routes: { p: "route-p" } });
  assert.equal(out.root[0].name, ROOT_PLUGIN);
  assert.deepEqual(Object.values(out.root[0].config.agents), [{ mode: "facts", scopeBytes: 2048 }, { mode: "off", scopeBytes: 2048 }]);
  assert.equal(out.root[0].config.captureRoute, null);
  assert.deepEqual(out.preset(definition.agents[0]), [{ id: "littlewhale-memory-block", name: PLUGIN, config: { folder: "/engine/swarm-memory", swarmId: "team", injectBytes: 0, contextWindow: 32000 } }]);
  assert.deepEqual(out.preset(definition.agents[1]), []);
});

test("with memory off for every agent nothing is mounted, and a digest model is a provider's route", () => {
  const off = { memoryMode: "off" };
  assert.deepEqual(memory.compile({ definition, options: off, optionsFor: () => off, paths }), {});
  const digest = { memoryMode: "digest", memoryCaptureModel: "p/small" };
  assert.deepEqual(memory.compile({ definition, options: digest, optionsFor: () => digest, paths, routes: { p: "route-p" } }).root[0].config.captureRoute, { provider: "route-p", model: "small" });
});
