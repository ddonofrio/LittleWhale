import assert from "node:assert/strict";
import { test } from "node:test";
import { problemsOfFeature } from "../../definition/options.mjs";
import feature, { PLUGIN } from "./feature.mjs";
import { createThinkSplitter, defaultThinking, estimatePromptTokens, sizeInBillions, splitThink, thinkingFor, windowBudget } from "./rule.mjs";
import { inlineThinkTransform, INLINE_NOTE, windowBudgetTransform } from "./transforms.mjs";

test("the feature is a sound declaration; compile mounts the plugin and the transforms the options turn on", () => {
  assert.deepEqual(problemsOfFeature(feature), []);
  const definition = { providers: [{ id: "local", kind: "custom" }, { id: "or", kind: "openrouter" }], agents: [] };
  const options = { thinkingDefault: "provider", preserveThinking: "template", windowThinkingBudget: true, inlineThinkTags: true, thoughtOpenedByTemplate: false };
  const withAgents = { ...definition, agents: [{ id: "a", models: [] }, { id: "b", models: [] }] };
  const on = feature.compile({ definition: withAgents, options, optionsFor: (agent) => ({ ...options, thoughtOpenedByTemplate: agent.id === "b" }), routes: {} });
  assert.equal(on.root[0].name, PLUGIN);
  assert.deepEqual(on.root[0].config.opened, { "lw-a": false, "lw-b": true });
  assert.deepEqual(on.gateway.map((transform) => transform.id), ["reasoning-window-budget", "reasoning-inline-think"]);
  const off = feature.compile({ definition, options: { ...options, windowThinkingBudget: false, inlineThinkTags: false }, optionsFor: () => options, routes: {} });
  assert.deepEqual(off.gateway, []);
});

test("model sizes come from the id's segments, right to left", () => {
  assert.equal(sizeInBillions("unsloth/Qwen3.5-9B-GGUF"), 9);
  assert.equal(sizeInBillions("Qwen3.6-35B-A3B"), 35);
  assert.equal(sizeInBillions("qwen3.5-0.8b"), 0.8);
  assert.equal(sizeInBillions("model-600M"), 0.6);
  assert.equal(sizeInBillions("qwen3.5"), null);
});

test("Unsloth Studio's rule turns thinking off for Qwen3.5 and Qwen3.6 of 9B or less; an effort wins", () => {
  assert.equal(defaultThinking("unsloth-families", "qwen3.5-4b"), false);
  assert.equal(defaultThinking("unsloth-families", "unsloth/Qwen3.5-9B-GGUF"), false);
  assert.equal(defaultThinking("unsloth-families", "qwen3.5-35b-a3b"), true);
  assert.equal(defaultThinking("unsloth-families", "llama-3.1-8b"), null);
  assert.equal(defaultThinking("provider", "qwen3.5-4b"), null);
  assert.equal(defaultThinking("on", "x"), true);
  assert.equal(defaultThinking("off", "x"), false);
  assert.equal(thinkingFor({ effort: "high", modelId: "qwen3.5-4b", thinkingDefault: "unsloth-families" }), true);
  assert.equal(thinkingFor({ effort: "off", modelId: "x", thinkingDefault: "on" }), false);
});

test("the window budget leaves the answer a quarter of the room, or half of it up to 1024 tokens", () => {
  assert.equal(windowBudget({ contextWindow: 8192, promptTokens: 4096 }), 3072);
  assert.equal(windowBudget({ contextWindow: 100000, promptTokens: 20000 }), 60000);
  assert.equal(windowBudget({ contextWindow: 8192, promptTokens: 9000 }), null);
  assert.equal(windowBudget({ contextWindow: 8192, promptTokens: 4096, maxTokens: 1000 }), 500);
  assert.equal(windowBudget({ contextWindow: null, promptTokens: 10 }), null);
  assert.equal(estimatePromptTokens({ messages: [] }), 2);
});

test("a leading thought is split from the answer's text; text without an opener is the answer", () => {
  assert.deepEqual(splitThink("<think>a</think>b"), { reasoning: "a", content: "b", split: true });
  assert.deepEqual(splitThink("  <thinking>a</thinking>\n\nb"), { reasoning: "a", content: "b", split: true });
  assert.deepEqual(splitThink("[THINK]a[/THINK]b"), { reasoning: "a", content: "b", split: true });
  assert.deepEqual(splitThink("<think>a"), { reasoning: "a", content: "", split: true });
  assert.deepEqual(splitThink("a</think>b"), { reasoning: "", content: "a</think>b", split: false });
  assert.deepEqual(splitThink("plain answer"), { reasoning: "", content: "plain answer", split: false });
  assert.deepEqual(splitThink("x <think>a</think>"), { reasoning: "", content: "x <think>a</think>", split: false });
});

test("when the template opened the thought, text is reasoning until a closer, and all reasoning without one", () => {
  assert.deepEqual(splitThink("a</think>\nb", { opened: true }), { reasoning: "a", content: "b", split: true });
  assert.deepEqual(splitThink("a[/THINK]b", { opened: true }), { reasoning: "a", content: "b", split: true });
  assert.deepEqual(splitThink("all thought", { opened: true }), { reasoning: "all thought", content: "", split: true });
});

test("the splitter streams at once, holding only what could still become a tag", () => {
  const plain = createThinkSplitter();
  assert.deepEqual(["Hel", "lo <", "b>"].map((text) => plain.feed(text)), [
    { reasoning: "", content: "Hel" },
    { reasoning: "", content: "lo <" },
    { reasoning: "", content: "b>" },
  ]);
  const opener = createThinkSplitter();
  assert.deepEqual(["<th", "ink>ab", "c</thi", "nk>an", "swer"].map((text) => opener.feed(text)), [
    { reasoning: "", content: "" },
    { reasoning: "ab", content: "" },
    { reasoning: "c", content: "" },
    { reasoning: "", content: "an" },
    { reasoning: "", content: "swer" },
  ]);
  assert.deepEqual(opener.end(), { reasoning: "", content: "" });
  const opened = createThinkSplitter({ opened: true });
  assert.deepEqual(["We", "igh</", "x", "</think>", " B"].map((text) => opened.feed(text)), [
    { reasoning: "We", content: "" },
    { reasoning: "igh", content: "" },
    { reasoning: "</x", content: "" },
    { reasoning: "", content: "" },
    { reasoning: "", content: "B" },
  ]);
});

test("the inline transform edits a whole answer and a stream, and notes the change once", () => {
  const notes = [];
  const context = { api: "openai", path: "/chat/completions", model: "m", note: (text) => notes.push(text) };
  const transform = inlineThinkTransform();
  const body = transform.response({ choices: [{ message: { content: "<think>a</think>b" } }] }, context);
  assert.deepEqual(body.choices[0].message, { content: "b", reasoning_content: "a" });
  const stage = transform.stream(context);
  const chunk = (content, finish = null) => ({ id: "c", object: "chat.completion.chunk", created: 0, model: "m", choices: [{ index: 0, delta: { content }, finish_reason: finish }] });
  const out = [stage.chunk(chunk("<think>a</th")), stage.chunk(chunk("ink>b")), stage.chunk(chunk("c", "stop"))].map((payload) => payload.choices[0].delta);
  assert.deepEqual(out, [{ reasoning_content: "a" }, { content: "b" }, { content: "c" }]);
  assert.deepEqual(stage.end(), []);
  assert.deepEqual(notes, [INLINE_NOTE, INLINE_NOTE]);
  const live = transform.stream(context);
  assert.deepEqual(live.chunk(chunk("Hello")).choices[0].delta, { content: "Hello" });
  const opened = transform.stream({ ...context, fields: { thoughtOpened: true } });
  assert.deepEqual(opened.chunk(chunk("Weigh")).choices[0].delta, { reasoning_content: "Weigh" });
});

test("the window budget transform writes thinking_budget_tokens on the providers it serves", () => {
  const transform = windowBudgetTransform(new Set(["local"]));
  const context = (route, thinking = true) => ({ route, api: "openai", path: "/chat/completions", fields: { reasoning: { contextWindow: 8192, thinking } } });
  assert.equal(transform.applies(context("local")), true);
  assert.equal(transform.applies(context("other")), false);
  assert.equal(transform.applies(context("local", false)), false);
  const body = transform.request({ messages: [{ role: "user", content: "x".repeat(4096 * 4 - 40) }] }, context("local"));
  assert.ok(Math.abs(body.thinking_budget_tokens - 3072) <= 2);
});
