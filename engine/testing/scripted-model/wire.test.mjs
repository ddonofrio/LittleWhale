// How the scripted model's steps look on the wire: OpenAI Chat Completions chunks, completions, and error envelopes.
import assert from "node:assert/strict";
import { test } from "node:test";
import { call, callRaw, calls, fail, hang, overflow, rateLimit, say } from "./steps.mjs";
import { completionOf, errorOf, promptTokens, responseOf, responsesEvents, responsesStallEvents, responsesUsageOf, stallChunks, streamChunks, usageOf } from "./wire.mjs";

const context = { number: 3, model: "lead", created: 1700000000, promptTokens: 10, contextWindow: 32000 };
const chunk = (delta, finish = null) => ({
  id: "chatcmpl-scripted-3", object: "chat.completion.chunk", created: 1700000000, model: "lead", choices: [{ index: 0, delta, finish_reason: finish }],
});

test("prompt tokens are the request's messages serialized, four characters a token", () => {
  assert.equal(promptTokens({ messages: [{ role: "user", content: "hello" }] }), Math.ceil(JSON.stringify([{ role: "user", content: "hello" }]).length / 4));
  assert.equal(promptTokens({}), 1);
});

test("usage is estimated from the answer unless the step gives it", () => {
  assert.deepEqual(usageOf(say("12345678", { reasoning: "abcd" }), context), { prompt_tokens: 10, completion_tokens: 3, total_tokens: 13 });
  assert.deepEqual(usageOf(call("ab", { x: 1 }), context), { prompt_tokens: 10, completion_tokens: 3, total_tokens: 13 });
  assert.deepEqual(usageOf(say("x", { usage: { completion_tokens: 50 } }), context), { prompt_tokens: 10, completion_tokens: 50, total_tokens: 60 });
  assert.deepEqual(usageOf(say("x", { usage: { prompt_tokens: 8, cost: 0.5, prompt_tokens_details: { cached_tokens: 3 } } }), context), {
    prompt_tokens: 8, completion_tokens: 1, total_tokens: 9, cost: 0.5, prompt_tokens_details: { cached_tokens: 3 },
  });
  assert.equal(usageOf(say("x", { usage: false }), context), null);
  assert.equal("usage" in streamChunks(say("x", { usage: false }), context).at(-1), false);
});

test("a text answer streams one delta with the role, then the finish reason with usage", () => {
  assert.deepEqual(streamChunks(say("Hello."), context), [
    chunk({ role: "assistant", content: "Hello." }),
    { ...chunk({}, "stop"), usage: { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12 } },
  ]);
});

test("reasoning streams as reasoning_content before the text, cut at chunkSize", () => {
  const chunks = streamChunks(say("Hello", { reasoning: "Think", chunkSize: 3 }), context);
  assert.deepEqual(chunks.map((item) => item.choices[0].delta), [
    { role: "assistant", reasoning_content: "Thi" },
    { reasoning_content: "nk" },
    { content: "Hel" },
    { content: "lo" },
    {},
  ]);
});

test("an empty text answer still streams one content delta", () => {
  assert.deepEqual(streamChunks(say(""), context)[0].choices[0].delta, { role: "assistant", content: "" });
});

test("a tool call streams its id, name, and arguments under its index", () => {
  const chunks = streamChunks(call("write", { path: "a" }, { text: "Writing." }), context);
  assert.deepEqual(chunks.map((item) => item.choices[0].delta), [
    { role: "assistant", content: "Writing." },
    { tool_calls: [{ index: 0, id: "call_3_0", type: "function", function: { name: "write", arguments: '{"path":"a"}' } }] },
    {},
  ]);
  assert.equal(chunks.at(-1).choices[0].finish_reason, "tool_calls");
});

test("tool call arguments are cut at chunkSize, the later pieces under the same index", () => {
  const deltas = streamChunks(callRaw("w", '{"a":', { chunkSize: 3, id: "c1" }), context).map((item) => item.choices[0].delta);
  assert.deepEqual(deltas, [
    { role: "assistant", tool_calls: [{ index: 0, id: "c1", type: "function", function: { name: "w", arguments: '{"a' } }] },
    { tool_calls: [{ index: 0, function: { arguments: '":' } }] },
    {},
  ]);
});

test("several tool calls stream with their own indexes", () => {
  const deltas = streamChunks(calls([{ name: "a" }, { name: "b", id: "x" }]), context).map((item) => item.choices[0].delta);
  assert.deepEqual(deltas.slice(0, 2), [
    { role: "assistant", tool_calls: [{ index: 0, id: "call_3_0", type: "function", function: { name: "a", arguments: "{}" } }] },
    { tool_calls: [{ index: 1, id: "x", type: "function", function: { name: "b", arguments: "{}" } }] },
  ]);
});

test("a non-streamed answer is one completion with the whole message", () => {
  assert.deepEqual(completionOf(say("Hi", { reasoning: "r", finish: "length" }), context), {
    id: "chatcmpl-scripted-3", object: "chat.completion", created: 1700000000, model: "lead",
    choices: [{ index: 0, message: { role: "assistant", content: "Hi", reasoning_content: "r" }, finish_reason: "length" }],
    usage: { prompt_tokens: 10, completion_tokens: 1, total_tokens: 11 },
  });
  assert.deepEqual(completionOf(call("ls", {}, { id: "c" }), context).choices[0].message, {
    role: "assistant", content: null, tool_calls: [{ id: "c", type: "function", function: { name: "ls", arguments: "{}" } }],
  });
});

test("an error is OpenAI's envelope, with Retry-After when the step gives it", () => {
  assert.deepEqual(errorOf(rateLimit(4), context), {
    status: 429,
    headers: { "retry-after": "4" },
    body: { error: { message: "Rate limit reached for requests. Please try again in 4s.", type: "requests", param: null, code: "rate_limit_exceeded" } },
  });
  assert.deepEqual(errorOf(fail(418), context).headers, {});
  assert.match(errorOf(overflow(), context).body.error.message, /maximum context length is 32000 tokens\. However, your messages resulted in 32001 tokens/);
});

test("a stall sends the first chunks of its answer and never the finishing one", () => {
  assert.deepEqual(stallChunks(hang(), context), []);
  const two = stallChunks(hang({ afterChunks: 2, from: say("abcdef", { chunkSize: 2 }) }), context);
  assert.deepEqual(two.map((item) => item.choices[0].delta.content), ["ab", "cd"]);
  assert.equal(stallChunks(hang({ afterChunks: 99, from: say("ab") }), context).length, 1);
});

test("a Responses request's prompt tokens are its input serialized", () => {
  const input = [{ role: "user", content: [{ type: "input_text", text: "hello" }] }];
  assert.equal(promptTokens({ input }), Math.ceil(JSON.stringify(input).length / 4));
});

test("a Responses answer reports the usage under the Responses names", () => {
  assert.deepEqual(responsesUsageOf(say("x", { usage: { prompt_tokens: 100, completion_tokens: 30, prompt_tokens_details: { cached_tokens: 60 }, completion_tokens_details: { reasoning_tokens: 20 } } }), context), {
    input_tokens: 100, input_tokens_details: { cached_tokens: 60 }, output_tokens: 30, output_tokens_details: { reasoning_tokens: 20 }, total_tokens: 130,
  });
  assert.equal(responsesUsageOf(say("x", { usage: false }), context), null);
});

test("a streamed Responses answer: reasoning summary, text, and function calls as output items, then the completed response", () => {
  const events = responsesEvents(say("Hi there", { reasoning: "think", chunkSize: 4 }), context);
  assert.deepEqual(events.map((event) => event.type), [
    "response.created",
    "response.output_item.added", "response.reasoning_summary_part.added", "response.reasoning_summary_text.delta", "response.reasoning_summary_text.delta", "response.reasoning_summary_text.done", "response.output_item.done",
    "response.output_item.added", "response.content_part.added", "response.output_text.delta", "response.output_text.delta", "response.output_text.done", "response.content_part.done", "response.output_item.done",
    "response.completed",
  ]);
  assert.deepEqual(events.filter((event) => event.type === "response.output_text.delta").map((event) => event.delta), ["Hi t", "here"]);
  assert.deepEqual(events.map((event) => event.sequence_number), events.map((_, index) => index));
  const done = events.at(-1).response;
  assert.equal(done.status, "completed");
  assert.deepEqual(done.output.map((item) => item.type), ["reasoning", "message"]);
  assert.equal(done.usage.input_tokens, 10);

  const called = responsesEvents(call("read", { path: "a" }), context);
  const item = called.find((event) => event.type === "response.output_item.done").item;
  assert.deepEqual(item, { type: "function_call", id: "fc_3_0", call_id: "call_3_0", name: "read", arguments: '{"path":"a"}', status: "completed" });
  assert.equal(called.find((event) => event.type === "response.function_call_arguments.done").arguments, '{"path":"a"}');
  assert.equal(called.some((event) => event.type === "response.output_text.delta"), false);
});

test("a Responses answer cut by the output limit ends incomplete, and a stall never sends the end", () => {
  const cut = responsesEvents(say("Hi", { finish: "length" }), context).at(-1);
  assert.equal(cut.type, "response.incomplete");
  assert.deepEqual(cut.response.incomplete_details, { reason: "max_output_tokens" });
  const stalled = responsesStallEvents(hang({ afterChunks: 2 }), context);
  assert.equal(stalled.length, 2);
  assert.equal(stalled.some((event) => event.type === "response.completed"), false);
  assert.deepEqual(responseOf(say("Hi"), context).output[0].content[0], { type: "output_text", text: "Hi", annotations: [] });
});
