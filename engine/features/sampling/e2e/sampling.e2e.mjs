// The sampling feature through the public API, on the scripted model: the agent's settings, the harness's
// overrides, the family tables, Qwen3's thinking settings, and a retry carrying the same settings.
import assert from "node:assert/strict";
import { covers, harness, say, serverError, test } from "../../../testing/index.mjs";

const NULLS = { temperature: null, topP: null, topK: null, minP: null, presencePenalty: null, frequencyPenalty: null, repetitionPenalty: null };
/** The sampling fields of a request body. */
const sent = (request) => {
  const out = {};
  for (const key of ["temperature", "top_p", "top_k", "min_p", "presence_penalty", "frequency_penalty", "repetition_penalty"]) if (key in request.body) out[key] = request.body[key];
  return out;
};

/**
 * A lead running `modelId` on the scripted provider, answered by `answers` in order. The reasoning feature, whose
 * thinkingDefault decides whether a request thinks, is mounted only when its options are given; `features` adds others.
 */
function on(t, { modelId, effort, sampling, options, reasoning, answers = [say("Done.")], features = [] }) {
  let count = 0;
  return harness(t, {
    features: ["sampling", ...(reasoning ? ["reasoning"] : []), ...features],
    agents: [{ models: [{ providerId: "scripted", modelId, contextWindow: 32768, maxOutput: 4096, ...(effort ? { effort } : {}), ...(sampling ? { sampling } : {}) }] }],
    options: { sampling: { ...NULLS, ...options }, ...(reasoning ? { reasoning } : {}) },
    script: [],
    routes: [{ match: (request) => request.model === modelId, respond: () => answers[Math.min(count++, answers.length - 1)] }],
  });
}
const requestsOf = (h, modelId) => h.model.requests.filter((request) => request.model === modelId);

test("an agent model's sampling settings are sent with its requests", async (t) => {
  covers(t, "sampling#agent-settings-sent", "sampling.samplingDefaults:none");
  const h = await on(t, { modelId: "plain", sampling: { temperature: 0.4, topP: 0.9, topK: 30, minP: 0.05, presencePenalty: 0.5, frequencyPenalty: 0.2, repetitionPenalty: 1.1 }, options: { samplingDefaults: "none" } });
  await h.send("Hello.");
  assert.deepEqual(sent(requestsOf(h, "plain")[0]), { temperature: 0.4, top_p: 0.9, top_k: 30, min_p: 0.05, presence_penalty: 0.5, frequency_penalty: 0.2, repetition_penalty: 1.1 });
});

test("the harness's settings override the agent's field by field", async (t) => {
  covers(t, "sampling#harness-overrides-agent", "sampling.temperature:typical", "sampling.topP:typical", "sampling.topK:typical", "sampling.minP:typical", "sampling.presencePenalty:typical", "sampling.frequencyPenalty:typical", "sampling.repetitionPenalty:typical");
  const h = await on(t, {
    modelId: "plain",
    sampling: { temperature: 0.4, topP: 0.9 },
    options: { samplingDefaults: "none", temperature: 70, topP: 80, topK: 40, minP: 5, presencePenalty: 50, frequencyPenalty: 30, repetitionPenalty: 105 },
  });
  await h.send("Hello.");
  assert.deepEqual(sent(requestsOf(h, "plain")[0]), { temperature: 0.7, top_p: 0.8, top_k: 40, min_p: 0.05, presence_penalty: 0.5, frequency_penalty: 0.3, repetition_penalty: 1.05 });
});

test("the smallest settings are sent as they are", async (t) => {
  covers(t, "sampling.temperature:min", "sampling.topP:min", "sampling.topK:min", "sampling.minP:min", "sampling.presencePenalty:min", "sampling.frequencyPenalty:min", "sampling.repetitionPenalty:min");
  const h = await on(t, { modelId: "plain", options: { samplingDefaults: "none", temperature: 0, topP: 0, topK: -1, minP: 0, presencePenalty: -200, frequencyPenalty: -200, repetitionPenalty: 1 } });
  await h.send("Hello.");
  assert.deepEqual(sent(requestsOf(h, "plain")[0]), { temperature: 0, top_p: 0, top_k: -1, min_p: 0, presence_penalty: -2, frequency_penalty: -2, repetition_penalty: 0.01 });
});

test("the largest settings are sent as they are", async (t) => {
  covers(t, "sampling.temperature:max", "sampling.topP:max", "sampling.topK:max", "sampling.minP:max", "sampling.presencePenalty:max", "sampling.frequencyPenalty:max", "sampling.repetitionPenalty:max");
  const h = await on(t, { modelId: "plain", options: { samplingDefaults: "none", temperature: 200, topP: 100, topK: 200, minP: 100, presencePenalty: 200, frequencyPenalty: 200, repetitionPenalty: 200 } });
  await h.send("Hello.");
  assert.deepEqual(sent(requestsOf(h, "plain")[0]), { temperature: 2, top_p: 1, top_k: 200, min_p: 1, presence_penalty: 2, frequency_penalty: 2, repetition_penalty: 2 });
});

test("with no harness settings and no agent settings, a model no table knows is sent none", async (t) => {
  covers(t, "sampling.temperature:unlimited", "sampling.topP:unlimited", "sampling.topK:unlimited", "sampling.minP:unlimited", "sampling.presencePenalty:unlimited", "sampling.frequencyPenalty:unlimited", "sampling.repetitionPenalty:unlimited");
  const h = await on(t, { modelId: "plain", options: { samplingDefaults: "unsloth-families" } });
  await h.send("Hello.");
  const body = requestsOf(h, "plain")[0].body;
  for (const key of ["top_p", "top_k", "min_p", "presence_penalty", "frequency_penalty", "repetition_penalty"]) assert.equal(key in body, false, key);
});

test("Kilo Code's table fills the fields the agent leaves", async (t) => {
  covers(t, "sampling#family-fills-gaps", "sampling.samplingDefaults:kilo-families");
  const h = await on(t, { modelId: "gemini-2.5-pro", sampling: { temperature: 0.3 }, options: { samplingDefaults: "kilo-families" } });
  await h.send("Hello.");
  assert.deepEqual(sent(requestsOf(h, "gemini-2.5-pro")[0]), { temperature: 0.3, top_p: 0.95, top_k: 64 });
});

test("Unsloth Studio's table gives Qwen3 its thinking settings, or its non-thinking ones with thinking off", async (t) => {
  covers(t, "sampling#qwen3-thinking", "sampling.samplingDefaults:unsloth-families");
  const thinking = await on(t, { modelId: "unsloth/Qwen3-8B-GGUF", reasoning: { thinkingDefault: "on" }, options: { samplingDefaults: "unsloth-families" } });
  await thinking.send("Hello.");
  assert.deepEqual(sent(requestsOf(thinking, "unsloth/Qwen3-8B-GGUF")[0]), { temperature: 0.6, top_p: 0.95, top_k: 20, min_p: 0 });
  const quiet = await on(t, { modelId: "unsloth/Qwen3-8B-GGUF", reasoning: { thinkingDefault: "off" }, options: { samplingDefaults: "unsloth-families" } });
  await quiet.send("Hello.");
  assert.deepEqual(sent(requestsOf(quiet, "unsloth/Qwen3-8B-GGUF")[0]), { temperature: 0.7, top_p: 0.8, top_k: 20, min_p: 0 });
});

test("a retried request is sent with the same settings as the first", async (t) => {
  covers(t, "sampling#same-on-retry");
  const h = await on(t, { modelId: "plain", sampling: { temperature: 0.4, topK: 30 }, options: { samplingDefaults: "none" }, answers: [serverError(), say("Done.")], features: ["model-request-retry"] });
  await h.send("Hello.");
  const [first, second] = requestsOf(h, "plain");
  assert.deepEqual(sent(first), { temperature: 0.4, top_k: 30 });
  assert.deepEqual(sent(second), sent(first));
});
