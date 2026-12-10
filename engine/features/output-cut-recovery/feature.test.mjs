import assert from "node:assert/strict";
import { test } from "node:test";
import { problemsOfFeature } from "../../definition/options.mjs";
import feature, { openrouterRoutes, PLUGIN } from "./feature.mjs";
import { ANSWER_CONTINUATIONS } from "./rules.mjs";
import { FIELD, thinkingOff, thinkingOffTransform } from "./transforms.mjs";

test("the output-cut-recovery feature is a sound declaration whose choices are the rule's values", () => {
  assert.deepEqual(problemsOfFeature(feature), []);
  assert.deepEqual(feature.options[1].choices.map((choice) => choice.id), ANSWER_CONTINUATIONS);
});

test("the presets: two continuations for littlewhale and unsloth, none for deepseek and kilo", () => {
  assert.deepEqual(feature.options[0].presets, { littlewhale: 2, deepseek: 0, kilo: 0, unsloth: 2 });
  assert.deepEqual(feature.options[1].presets, { littlewhale: "message", deepseek: "off", kilo: "off", unsloth: "prefill" });
});

test("compile mounts the plugin at the root, and the thinking-off transform only while continuations are on", () => {
  const on = feature.compile({ definition: { agents: [] }, options: { lengthContinuations: 2, answerContinuation: "prefill" }, routes: {} });
  assert.deepEqual(on.root, [{ id: "littlewhale-output-cut-recovery", name: PLUGIN, config: { lengthContinuations: 2, answerContinuation: "prefill", models: {} } }]);
  assert.deepEqual(on.gateway.map((transform) => transform.id), ["output-cut-recovery-thinking-off"]);
  assert.deepEqual(feature.compile({ definition: { agents: [] }, options: { lengthContinuations: 0, answerContinuation: "off" }, routes: {} }).gateway, []);
});

test("the OpenRouter routes are those of the definition's OpenRouter providers", () => {
  assert.deepEqual(openrouterRoutes({ providers: [{ id: "or", kind: "openrouter" }, { id: "local", kind: "custom" }] }, { or: "lw-or", local: "lw-local" }), ["lw-or"]);
});

test("thinking off sets enable_thinking false and removes thinking budgets and effort", () => {
  const body = thinkingOff({ chat_template_kwargs: { preserve_thinking: true, enable_thinking: true }, thinking_budget_tokens: 100, reasoning_effort: "high", reasoning: { effort: "high" } });
  assert.deepEqual(body, { chat_template_kwargs: { preserve_thinking: true, enable_thinking: false }, reasoning: { enabled: false } });
  assert.deepEqual(thinkingOff({}, { openrouter: true }).reasoning, { enabled: false });
  assert.equal(thinkingOff({}).reasoning, undefined);
  const transform = thinkingOffTransform(["lw-or"]);
  assert.deepEqual(transform.request({}, { route: "lw-or" }).reasoning, { enabled: false });
  const context = (fields) => ({ api: "openai", path: "/v1/chat/completions", fields });
  assert.equal(transform.applies(context({ [FIELD]: { thinking: false } })), true);
  assert.equal(transform.applies(context({})), false);
  assert.equal(transform.applies({ ...context({ [FIELD]: { thinking: false } }), api: "anthropic" }), false);
});
