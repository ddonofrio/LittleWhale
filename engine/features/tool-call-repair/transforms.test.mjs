// The tool-call-repair transform on Chat Completions bodies and streams.
import assert from "node:assert/strict";
import { test } from "node:test";
import { cutOffArguments, TRUNCATED_TOOL_TURN_MESSAGE } from "./rules.mjs";
import { repairCall, repairTransform } from "./transforms.mjs";

const READ = { type: "function", function: { name: "read", parameters: { type: "object", properties: { file_path: { type: "string" } }, required: ["file_path"] } } };

function exchange(options = { repairToolNames: "fuzzy", repairArguments: "heal" }) {
  const notes = [];
  const context = { api: "openai", path: "/v1/chat/completions", fields: {}, note: (text) => notes.push(text) };
  const transform = repairTransform(options);
  transform.request({ tools: [READ], messages: [] }, context);
  return { transform, context, notes };
}

const chunk = (delta, finish = null) => ({ id: "c", object: "chat.completion.chunk", created: 0, model: "m", choices: [{ index: 0, delta, finish_reason: finish }] });

test("one call is renamed, healed, and given an id, with a note for each", () => {
  const tools = new Map([["read", READ.function.parameters]]);
  const { call, notes } = repairCall({ name: "READ", arguments: "{'file_path': 'a'}" }, { tools, names: "fuzzy", args: "heal", cut: false });
  assert.equal(call.name, "read");
  assert.deepEqual(JSON.parse(call.arguments), { file_path: "a" });
  assert.match(call.id, /^call_/);
  assert.equal(notes.length, 3);
});

test("streamed call deltas are gathered and come out repaired before the finish", () => {
  const { transform, context } = exchange();
  const s = transform.stream(context);
  assert.equal(s.chunk(chunk({ tool_calls: [{ index: 0, id: "x", type: "function", function: { name: "Read", arguments: "{'file_" } }] })), null);
  assert.equal(s.chunk(chunk({ tool_calls: [{ index: 0, function: { arguments: "path': 'a'}" } }] })), null);
  const out = [s.chunk(chunk({}, "tool_calls"))].flat();
  const calls = out[0].choices[0].delta.tool_calls;
  assert.equal(calls[0].id, "x");
  assert.equal(calls[0].function.name, "read");
  assert.deepEqual(JSON.parse(calls[0].function.arguments), { file_path: "a" });
  assert.equal(out.at(-1).choices[0].finish_reason, "tool_calls");
});

test("text in a stream passes through", () => {
  const { transform, context } = exchange();
  const s = transform.stream(context);
  assert.equal(s.chunk(chunk({ content: "hi" })).choices[0].delta.content, "hi");
});

test("a call cut off by the length limit replays readable arguments, with the truncation notice", () => {
  const { transform, context, notes } = exchange();
  const s = transform.stream(context);
  s.chunk(chunk({ tool_calls: [{ index: 0, id: "x", type: "function", function: { name: "read", arguments: '{"file_path": "a' } }] }));
  const out = [s.chunk(chunk({}, "length"))].flat();
  assert.equal(out[0].choices[0].delta.tool_calls[0].function.arguments, cutOffArguments('{"file_path": "a'));
  assert.ok(notes.includes(TRUNCATED_TOOL_TURN_MESSAGE));
});

test("a non-streamed answer's calls are repaired", () => {
  const { transform, context } = exchange();
  const body = { choices: [{ index: 0, message: { role: "assistant", content: null, tool_calls: [{ id: "x", type: "function", function: { name: "read", arguments: "a.txt" } }] }, finish_reason: "tool_calls" }] };
  transform.response(body, context);
  assert.deepEqual(JSON.parse(body.choices[0].message.tool_calls[0].function.arguments), { file_path: "a.txt" });
});

test("tool results without an id in the request get one", () => {
  const transform = repairTransform({ repairToolNames: "off", repairArguments: "report" });
  const body = { tools: [READ], messages: [{ role: "assistant", tool_calls: [{ id: "c1", function: { name: "read" } }] }, { role: "tool", content: "x" }] };
  transform.request(body, { api: "openai", path: "/v1/chat/completions", note() {} });
  assert.equal(body.messages[1].tool_call_id, "c1");
});
