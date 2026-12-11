import assert from "node:assert/strict";
import { test } from "node:test";
import { problemsOfFeature } from "../../definition/options.mjs";
import feature, { declaredModels, PLUGIN } from "./feature.mjs";

test("the output-token-cap feature is a sound declaration", () => {
  assert.deepEqual(problemsOfFeature(feature), []);
});

test("the presets cap replies at 8192 for littlewhale and unsloth, 32000 for kilo, and the model's limit for deepseek", () => {
  assert.deepEqual(feature.options[0].presets, { littlewhale: 8192, deepseek: null, kilo: 32000, unsloth: 8192 });
});

test("the declared models are read by route and model, and routes without a catalog are marked", () => {
  const definition = { agents: [{ models: [{ providerId: "local", modelId: "q", contextWindow: 8192 }, { providerId: "or", modelId: "m", maxOutput: 1000 }] }] };
  assert.deepEqual(declaredModels(definition, { local: "lw-local", or: "openrouter" }), {
    "lw-local\nq": { contextWindow: 8192, maxOutput: null, catalog: false },
    "openrouter\nm": { contextWindow: null, maxOutput: 1000, catalog: true },
  });
});

test("compile mounts the plugin at the root with the option and the declared models", () => {
  const out = feature.compile({ definition: { agents: [] }, options: { maxOutputTokens: 512 }, routes: {} });
  assert.deepEqual(out, { root: [{ id: "littlewhale-output-token-cap", name: PLUGIN, config: { maxOutputTokens: 512, models: {} } }] });
});
