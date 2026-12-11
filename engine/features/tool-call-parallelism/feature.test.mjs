import assert from "node:assert/strict";
import { test } from "node:test";
import { problemsOfFeature } from "../../definition/options.mjs";
import parallelism, { PLUGIN } from "./feature.mjs";

const definition = { agents: [{ id: "lead" }, { id: "small" }] };
const optionsFor = (agent) => (agent.id === "small" ? { maxParallelToolCalls: 1, oneCallPerStep: true } : { maxParallelToolCalls: 4, oneCallPerStep: false });

test("the tool-call-parallelism feature is a sound declaration", () => {
  assert.deepEqual(problemsOfFeature(parallelism), []);
});

test("the presets: littlewhale 4, deepseek 10, kilo 64, unsloth 1, and one call per step off everywhere", () => {
  assert.deepEqual(parallelism.options[0].presets, { littlewhale: 4, deepseek: 10, kilo: 64, unsloth: 1 });
  assert.deepEqual(parallelism.options[1].presets, { littlewhale: false, deepseek: false, kilo: false, unsloth: false });
});

test("compile gives each agent's executor its limit, and mounts the plugin for the agents that run one call a step", () => {
  const out = parallelism.compile({ definition, optionsFor });
  assert.deepEqual(out.executor({ id: "lead" }), { maxParallel: 4 });
  assert.deepEqual(out.executor({ id: "small" }), { maxParallel: 1 });
  assert.deepEqual(out.root, [{ id: "littlewhale-tool-call-parallelism", name: PLUGIN, config: { oneCallPerStep: { "lw-small": true } } }]);
});

test("without one call per step anywhere, no plugin is mounted", () => {
  assert.deepEqual(parallelism.compile({ definition, optionsFor: () => ({ maxParallelToolCalls: 2, oneCallPerStep: false }) }).root, []);
});
