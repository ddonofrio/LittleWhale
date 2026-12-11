// The text-tool-calls transform on Chat Completions bodies and streams.
import assert from "node:assert/strict";
import { test } from "node:test";
import { RETRY_FIELD, textCallsTransform } from "./transforms.mjs";

const READ = { type: "function", function: { name: "read", parameters: { type: "object", properties: { file_path: { type: "string" }, limit: { type: "integer" } } } } };
const CALL = '<tool_call>{"name": "read", "arguments": {"file_path": "a", "limit": "2"}}</tool_call>';

/** A fresh exchange context, with its notes. */
function exchange(body, fields = {}) {
  const notes = [];
  const context = { api: "openai", path: "/v1/chat/completions", fields, note: (text) => notes.push(text) };
  const transform = textCallsTransform();
  transform.request(body, context);
  return { transform, context, notes };
}

const chunk = (delta, finish = null) => ({ id: "c", object: "chat.completion.chunk", created: 0, model: "m", choices: [{ index: 0, delta, finish_reason: finish }] });

/** Runs a stream of content pieces then a stop, and returns every chunk out. */
function stream(pieces, body = { tools: [READ] }, fields) {
  const { transform, context, notes } = exchange(body, fields);
  const s = transform.stream(context);
  if (!s) return { out: null, notes };
  const out = [];
  for (const piece of pieces) out.push(...[s.chunk(chunk({ content: piece }))].flat().filter(Boolean));
  out.push(...[s.chunk(chunk({}, "stop"))].flat().filter(Boolean));
  out.push(...s.end());
  return { out, notes };
}

test("a streamed call becomes a tool_calls chunk with typed arguments, and the finish becomes tool_calls", () => {
  const { out, notes } = stream(["Ok. ", CALL.slice(0, 20), CALL.slice(20)]);
  const text = out.map((c) => c.choices[0].delta.content ?? "").join("");
  assert.equal(text, "Ok.");
  const calls = out.flatMap((c) => c.choices[0].delta.tool_calls ?? []);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].function.name, "read");
  assert.deepEqual(JSON.parse(calls[0].function.arguments), { file_path: "a", limit: 2 });
  assert.equal(out.at(-1).choices[0].finish_reason, "tool_calls");
  assert.equal(notes.length, 1);
});

test("a non-streamed answer's call becomes a tool call", () => {
  const { transform, context } = exchange({ tools: [READ] });
  const body = { choices: [{ index: 0, message: { role: "assistant", content: CALL }, finish_reason: "stop" }] };
  transform.response(body, context);
  assert.equal(body.choices[0].message.content, null);
  assert.equal(body.choices[0].message.tool_calls[0].function.name, "read");
  assert.equal(body.choices[0].finish_reason, "tool_calls");
});

test("a native tool call passes through, and held text is let out", () => {
  const { transform, context } = exchange({ tools: [READ] });
  const s = transform.stream(context);
  assert.equal(s.chunk(chunk({ content: "<tool_call>" })), null);
  const native = s.chunk(chunk({ tool_calls: [{ index: 0, id: "x", type: "function", function: { name: "read", arguments: "{}" } }] }));
  assert.equal(native.choices[0].delta.content, "<tool_call>");
  assert.equal(native.choices[0].delta.tool_calls[0].id, "x");
});

test("an answer cut off by the length limit lets its held text out unparsed", () => {
  const { transform, context } = exchange({ tools: [READ] });
  const s = transform.stream(context);
  s.chunk(chunk({ content: CALL }));
  const out = [s.chunk(chunk({}, "length"))].flat();
  assert.equal(out[0].choices[0].delta.content, CALL);
  assert.equal(out.at(-1).choices[0].finish_reason, "length");
});

test("no tools, tool_choice none, or a JSON format leave the stream alone; the retry field turns it back on", () => {
  assert.equal(stream([CALL], {}).out, null);
  assert.equal(stream([CALL], { tools: [READ], tool_choice: "none" }).out, null);
  assert.equal(stream([CALL], { tools: [READ], response_format: { type: "json_object" } }).out, null);
  const retried = stream([CALL], { tools: [READ], tool_choice: "none" }, { [RETRY_FIELD]: true });
  assert.equal(retried.out.flatMap((c) => c.choices[0].delta.tool_calls ?? []).length, 1);
});

test("the transform applies only to Chat Completions", () => {
  const transform = textCallsTransform();
  assert.equal(transform.applies({ api: "openai", path: "/v1/chat/completions" }), true);
  assert.equal(transform.applies({ api: "anthropic", path: "/v1/messages" }), false);
});
