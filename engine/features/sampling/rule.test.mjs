import assert from "node:assert/strict";
import { test } from "node:test";
import { problemsOfFeature } from "../../definition/options.mjs";
import feature, { PLUGIN } from "./feature.mjs";
import { kiloSampling, unslothFamily, unslothSampling } from "./families.mjs";
import { optionSampling, resolveSampling } from "./rule.mjs";

const NONE = { samplingDefaults: "none", temperature: null, topP: null, topK: null, minP: null, presencePenalty: null, frequencyPenalty: null, repetitionPenalty: null };

test("the feature is a sound declaration, and compile mounts the plugin with every agent's models", () => {
  assert.deepEqual(problemsOfFeature(feature), []);
  const out = feature.compile({ definition: { agents: [{ id: "a", models: [{ providerId: "p", modelId: "m", sampling: { temperature: 0.5 } }] }] }, options: NONE, routes: { p: "lw-p" } });
  assert.equal(out.root[0].name, PLUGIN);
  assert.deepEqual(out.root[0].config.models["lw-a"][0].sampling, { temperature: 0.5 });
});

test("Kilo Code's families", () => {
  assert.deepEqual(kiloSampling("google/gemini-2.5-pro"), { temperature: 1, topP: 0.95, topK: 64 });
  assert.deepEqual(kiloSampling("gemini-2.0-flash"), {});
  assert.deepEqual(kiloSampling("moonshot/kimi-k2-instruct"), { temperature: 0.6 });
  assert.deepEqual(kiloSampling("kimi-k2.5"), { temperature: 1, topP: 0.95 });
  assert.deepEqual(kiloSampling("MiniMax-M2.1"), { temperature: 1, topP: 0.95, topK: 40 });
  assert.deepEqual(kiloSampling("inclusionai/ling-1t"), { temperature: 0.3, topP: 0.95, topK: 20 });
  assert.deepEqual(kiloSampling("multilingual-e5"), {});
  assert.deepEqual(kiloSampling("claude-sonnet-4"), {});
});

test("Unsloth Studio's families, with the Qwen3 thinking overlay", () => {
  assert.equal(unslothFamily("unsloth/Qwen3.5-9B-GGUF"), "qwen3.5");
  assert.equal(unslothFamily("unknown-model"), null);
  assert.deepEqual(unslothSampling("unknown-model"), {});
  const qwen = unslothSampling("unsloth/Qwen3-8B-GGUF");
  assert.ok(typeof qwen.temperature === "number");
  assert.deepEqual(unslothSampling("unsloth/Qwen3-8B-GGUF", true), { ...qwen, temperature: 0.6, topP: 0.95, topK: 20, minP: 0 });
  assert.deepEqual(unslothSampling("unsloth/Qwen3-8B-GGUF", false), { ...qwen, temperature: 0.7, topP: 0.8, topK: 20, minP: 0 });
  assert.equal(unslothSampling("Qwen3.6-27B").presencePenalty, 1.5);
});

test("options are hundredths, except top K; null sets nothing", () => {
  assert.deepEqual(optionSampling({ ...NONE, temperature: 70, topK: 40, presencePenalty: -150 }), { temperature: 0.7, topK: 40, presencePenalty: -1.5 });
  assert.deepEqual(optionSampling(NONE), {});
});

test("harness over agent over family, each field on its own", () => {
  const { sampling, sources } = resolveSampling({
    options: { ...NONE, samplingDefaults: "kilo-families", temperature: 20 },
    model: { temperature: 0.5, topP: 0.9, maxTokens: 100 },
    modelId: "gemini-2.5-pro",
    thinking: null,
  });
  assert.deepEqual(sampling, { temperature: 0.2, topP: 0.9, topK: 64 });
  assert.deepEqual(sources, { temperature: "harness", topP: "agent", topK: "family" });
  assert.deepEqual(resolveSampling({ options: NONE, modelId: "gemini-2.5-pro", thinking: null }).sampling, {});
});
