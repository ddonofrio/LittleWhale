import assert from "node:assert/strict";
import { test } from "node:test";
import { applyRequestFields, droppedText, isChatCompletions, requestFieldsTransform } from "./request-fields.mjs";

const CHAT = { chatCompletions: true };
const tools = () => [{ type: "function", function: { name: "read" } }, { type: "function", function: { name: "write" } }];
const request = (extra = {}) => ({ model: "m", messages: [{ role: "user", content: "hi" }], tools: tools(), ...extra });

test("only OpenAI-format routes posting to chat/completions carry fields", () => {
  assert.equal(isChatCompletions({ api: "openai", path: "/chat/completions" }), true);
  assert.equal(isChatCompletions({ api: "other", path: "/v1/chat/completions" }), true);
  assert.equal(isChatCompletions({ api: "anthropic", path: "/v1/messages" }), false);
  assert.equal(isChatCompletions({ api: "openai", path: "/responses" }), false);
});

test("toolChoice sets tool_choice as a word or a named function", () => {
  assert.equal(applyRequestFields(request(), { toolChoice: "none" }, CHAT).body.tool_choice, "none");
  assert.deepEqual(applyRequestFields(request(), { toolChoice: { name: "read" } }, CHAT).body.tool_choice, { type: "function", function: { name: "read" } });
});

test("toolChoice is dropped when the request offers no tools or not the named one", () => {
  const none = applyRequestFields(request({ tools: undefined }), { toolChoice: "required" }, CHAT);
  assert.equal(none.body.tool_choice, undefined);
  assert.deepEqual(none.dropped, [{ field: "toolChoice", reason: "the request offers no tools" }]);
  const missing = applyRequestFields(request(), { toolChoice: { name: "bash" } }, CHAT);
  assert.deepEqual(missing.dropped, [{ field: "toolChoice", reason: 'the request offers no tool named "bash"' }]);
});

test("dropTools removes the tools, the tool choice, and parallel_tool_calls", () => {
  const { body } = applyRequestFields(request({ tool_choice: "auto", parallel_tool_calls: true }), { dropTools: true }, CHAT);
  assert.deepEqual(Object.keys(body).sort(), ["messages", "model"]);
});

test("a later field wins over an earlier one: a tool choice after dropTools finds no tools", () => {
  const after = applyRequestFields(request(), { dropTools: true, toolChoice: "none" }, CHAT);
  assert.equal(after.body.tool_choice, undefined);
  assert.equal(after.dropped[0].field, "toolChoice");
  const before = applyRequestFields(request(), { toolChoice: "none", dropTools: true }, CHAT);
  assert.equal(before.body.tool_choice, undefined);
  assert.deepEqual(before.dropped, []);
});

test("responseFormat sets response_format, and refuses an unknown type", () => {
  const format = { type: "json_schema", json_schema: { name: "answer", schema: { type: "object" } } };
  assert.deepEqual(applyRequestFields(request(), { responseFormat: format }, CHAT).body.response_format, format);
  assert.equal(applyRequestFields(request(), { responseFormat: { type: "xml" } }, CHAT).dropped[0].field, "responseFormat");
});

test("sampling sets the wire fields, removes those set to null, and drops unknown or non-numeric ones", () => {
  const { body, dropped } = applyRequestFields(request({ top_p: 0.5 }), {
    sampling: { temperature: 0.6, topP: null, topK: 20, minP: 0, presencePenalty: 1.5, frequencyPenalty: 0.1, repetitionPenalty: 1.05, seed: 3, topA: "x" },
  }, CHAT);
  assert.deepEqual(
    { temperature: body.temperature, top_p: body.top_p, top_k: body.top_k, min_p: body.min_p, presence_penalty: body.presence_penalty, frequency_penalty: body.frequency_penalty, repetition_penalty: body.repetition_penalty },
    { temperature: 0.6, top_p: undefined, top_k: 20, min_p: 0, presence_penalty: 1.5, frequency_penalty: 0.1, repetition_penalty: 1.05 },
  );
  assert.deepEqual(dropped.map((item) => item.field), ["sampling.seed", "sampling.topA"]);
});

test("templateArguments merge into chat_template_kwargs, and null removes one", () => {
  const { body } = applyRequestFields(request({ chat_template_kwargs: { a: 1, b: 2 } }), { templateArguments: { enable_thinking: false, b: null } }, CHAT);
  assert.deepEqual(body.chat_template_kwargs, { a: 1, enable_thinking: false });
});

test("stop takes a string or a list", () => {
  assert.deepEqual(applyRequestFields(request(), { stop: "END" }, CHAT).body.stop, ["END"]);
  assert.deepEqual(applyRequestFields(request(), { stop: ["a", "b"] }, CHAT).body.stop, ["a", "b"]);
  assert.equal(applyRequestFields(request(), { stop: [] }, CHAT).dropped[0].field, "stop");
});

test("prefill appends the assistant's start and asks the server to continue it", () => {
  const { body } = applyRequestFields(request(), { prefill: "The answer is" }, CHAT);
  assert.deepEqual(body.messages.at(-1), { role: "assistant", content: "The answer is" });
  assert.equal(body.continue_final_message, true);
  assert.equal(body.add_generation_prompt, false);
});

test("maxTokens replaces the reply's limit in the field the request already uses, max_tokens by default", () => {
  assert.equal(applyRequestFields(request({ max_tokens: 27000 }), { maxTokens: 4096 }, CHAT).body.max_tokens, 4096);
  const completion = applyRequestFields(request({ max_completion_tokens: 27000 }), { maxTokens: 512 }, CHAT).body;
  assert.equal(completion.max_completion_tokens, 512);
  assert.equal(completion.max_tokens, undefined);
  assert.equal(applyRequestFields(request(), { maxTokens: 300 }, CHAT).body.max_tokens, 300);
  for (const bad of [0, 1.5, "100"]) assert.equal(applyRequestFields(request({ max_tokens: 9 }), { maxTokens: bad }, CHAT).dropped[0].field, "maxTokens");
});

test("fields this transform does not know are left alone", () => {
  const { body, dropped } = applyRequestFields(request(), { thinkingWindow: 8192 }, CHAT);
  assert.deepEqual(body, request());
  assert.deepEqual(dropped, []);
});

test("on a route in another format every well-known field is dropped and the body is unchanged", () => {
  const body = { model: "m", messages: [] };
  const result = applyRequestFields(body, { toolChoice: "none", sampling: { topK: 1 } }, { chatCompletions: false, api: "anthropic" });
  assert.deepEqual(result.body, { model: "m", messages: [] });
  assert.deepEqual(result.dropped.map((item) => item.reason), [
    'the provider speaks "anthropic", a format the gateway does not rewrite',
    'the provider speaks "anthropic", a format the gateway does not rewrite',
  ]);
});

test("the transform applies only when a well-known field is set, and notes each dropped field", () => {
  const context = { api: "openai", path: "/chat/completions", fields: { toolChoice: { name: "nope" } } };
  const notes = [];
  context.note = (text) => notes.push(text);
  assert.equal(requestFieldsTransform.applies({ fields: {} }), false);
  assert.equal(requestFieldsTransform.applies({ fields: { other: 1 } }), false);
  assert.equal(requestFieldsTransform.applies(context), true);
  requestFieldsTransform.request(request(), context);
  assert.deepEqual(notes, [droppedText("toolChoice", 'the request offers no tool named "nope"')]);
  assert.equal(notes[0], 'The request field "toolChoice" was not sent: the request offers no tool named "nope".');
});
