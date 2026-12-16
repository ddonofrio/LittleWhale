// A provider is called on its own protocol, whatever the runtime's catalog says of a model: through the public API
// and the real runtime, a model the catalog serves on another protocol and another address than its provider's
// (an aggregator's id `<vendor>/<model>` whose vendor has its own API) reaches the provider at Chat Completions,
// under its address, like a model the catalog does not describe. The harness is shaped like a training's judge:
// structured output under tool-required, no reasoning, a saved temperature of 0.
import assert from "node:assert/strict";
import { catalogChatModels } from "../../runtime/dsh.mjs";
import { call, harness, say, test } from "../../testing/index.mjs";

const KIND = "openrouter";
const WIRE = "openai-completions";
const SCHEMA = { type: "object", properties: { verdict: { type: "string" } }, required: ["verdict"], additionalProperties: false };

/** A model id the installed catalog serves for `KIND` on a protocol other than the kind's own, if it has one. */
function foreignModel() {
  for (const [id, api] of catalogChatModels(KIND) ?? []) if (api !== WIRE && id.includes("/")) return id;
  return null;
}

/** A scripted model's route answering `step` to every request for `modelId`, whatever path it came on. */
const answering = (modelId, step) => ({ match: (request) => request.model === modelId, respond: step });

/** A judge-shaped lead on a scripted provider of `KIND`, on the model `modelId`. */
function judge(t, modelId) {
  return harness(t, {
    providerKind: KIND,
    agents: [{ tools: [], models: [{ providerId: "scripted", modelId, contextWindow: 32000, maxOutput: 4096, efforts: ["none"], sampling: { temperature: 0 } }] }],
    features: ["structured-output", "sampling"],
    options: {
      "structured-output": { schema: JSON.stringify(SCHEMA), structuredOutputMode: "tool-required", structuredOutputRetries: 2 },
      sampling: { samplingDefaults: "none", temperature: null, topP: null, topK: null, minP: null, presencePenalty: null, frequencyPenalty: null, repetitionPenalty: null },
    },
    routes: [answering(modelId, call("structured_output", { verdict: "fine" }))],
  });
}

/** Run one judge turn on `modelId` and assert the provider got one Chat Completions request for it. */
async function assertChatCompletions(t, modelId) {
  const h = await judge(t, modelId);
  const answer = await h.send("Judge the work.");
  assert.deepEqual([answer.reason, answer.text], ["completed", '{"verdict":"fine"}'], modelId);
  const received = h.model.requests.map((request) => request.path);
  assert.deepEqual(received, ["/v1/chat/completions"], modelId);
  const [{ body }] = h.model.requests;
  assert.equal(body.model, modelId);
  assert.ok(Array.isArray(body.messages), modelId);
  assert.equal(body.system, undefined, modelId);
  assert.equal(body.tool_choice, "required", modelId);
  assert.ok(body.tools.every((tool) => tool.type === "function" && tool.function?.name), modelId);
  assert.equal(body.temperature, 0, modelId);
  assert.equal(body.reasoning_effort, undefined, modelId);
  assert.equal(body.reasoning, undefined, modelId);
  assert.equal(body.thinking, undefined, modelId);
}

test("a model the catalog serves on another protocol is called on its provider's own, at its provider's address", async (t) => {
  const modelId = foreignModel();
  if (!modelId) return t.skip(`the installed catalog serves every ${KIND} model on ${WIRE}`);
  await assertChatCompletions(t, modelId);
});

test("a model the catalog does not describe, with a vendor prefix, is called on its provider's protocol", async (t) => {
  await assertChatCompletions(t, "unknown-vendor/some-model");
});

test("a model the catalog serves on another protocol beside one it does not describe: both reach the provider's protocol", async (t) => {
  const modelId = foreignModel();
  if (!modelId) return t.skip(`the installed catalog serves every ${KIND} model on ${WIRE}`);
  const h = await harness(t, {
    providerKind: KIND,
    agents: [
      { tools: [], models: [{ providerId: "scripted", modelId, contextWindow: 32000, maxOutput: 4096 }] },
      { tools: [], models: [{ providerId: "scripted", modelId: "unknown-vendor/some-model", contextWindow: 32000, maxOutput: 4096 }] },
    ],
    routes: [answering(modelId, say("Hi."))],
  });
  const answer = await h.send("Hello.");
  assert.deepEqual([answer.reason, answer.text], ["completed", "Hi."]);
  assert.deepEqual(h.model.requests.map((request) => request.path), ["/v1/chat/completions"]);
});
