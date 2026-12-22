// The text-tool-calls transform on Chat Completions bodies and streams.
import assert from "node:assert/strict";
import { test } from "node:test";
import { leftoverNote } from "./leftover.mjs";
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

/** The chunk of a native call of read. */
const nativeCall = () => chunk({ tool_calls: [{ index: 0, id: "x", type: "function", function: { name: "read", arguments: "{}" } }] });

/** Runs an answer's chunks, a string being a piece of text, then a finish; returns its text, its calls, its last finish, and the notes. */
function answered(parts, finish = "tool_calls") {
  const { transform, context, notes } = exchange({ tools: [READ] });
  const s = transform.stream(context);
  const out = [...parts.map((part) => (typeof part === "string" ? chunk({ content: part }) : part)), chunk({}, finish)].flatMap((part) => [s.chunk(part)].flat()).filter(Boolean);
  out.push(...s.end());
  return { text: out.map((c) => c.choices[0].delta.content ?? "").join(""), calls: out.flatMap((c) => c.choices[0].delta.tool_calls ?? []).length, finish: out.at(-1).choices[0].finish_reason, notes };
}

test("leftover closing markup beside a native call is dropped with a note, before the call or after it", () => {
  const pieces = ["\n</function", ">", "\n", "</tool_call>"];
  for (const parts of [[...pieces, nativeCall()], [nativeCall(), ...pieces], ["\n</function>", nativeCall(), "\n</tool_call>"]]) {
    assert.deepEqual(answered(parts), { text: "", calls: 1, finish: "tool_calls", notes: [leftoverNote("</function>\n</tool_call>")] });
  }
});

test("closing markup with any other text beside a native call stays whole", () => {
  for (const pieces of [["</tool_call>", " is the closing tag."], ["The closing tag is ", "</tool_call>"], ["</tool_c"]]) {
    for (const parts of [[...pieces, nativeCall()], [nativeCall(), ...pieces]]) {
      assert.deepEqual(answered(parts), { text: pieces.join(""), calls: 1, finish: "tool_calls", notes: [] });
    }
  }
  assert.equal(answered(["</tool_call>", nativeCall(), " is the closing tag."]).text, "</tool_call> is the closing tag.");
});

test("whitespace before a native call goes out before it", () => {
  const { transform, context } = exchange({ tools: [READ] });
  const s = transform.stream(context);
  assert.equal(s.chunk(chunk({ content: "\n\n" })), null);
  assert.equal(s.chunk(nativeCall()).choices[0].delta.content, "\n\n");
});

test("closing markup in an answer without a call stays its text", () => {
  for (const finish of ["stop", "length"]) assert.deepEqual(answered(["</function>\n", "</tool_call>"], finish), { text: "</function>\n</tool_call>", calls: 0, finish, notes: [] });
});

test("closing markup left over after a call written as text is dropped, and stays when prose was sent before it", () => {
  const only = answered([CALL, "\n</tool_call>"], "stop");
  assert.deepEqual([only.text, only.calls, only.notes.includes(leftoverNote("</tool_call>"))], ["", 1, true]);
  const prose = answered(["Ok. ", CALL, "\n</tool_call>"], "stop");
  assert.deepEqual([prose.text, prose.calls, prose.notes.length], ["Ok. \n</tool_call>", 1, 1]);
});

test("a non-streamed answer's leftover markup beside a native call is dropped, and other text stays", () => {
  for (const [content, kept] of [["\n</function>\n</tool_call>", null], ["Reading. </tool_call>", "Reading. </tool_call>"]]) {
    const { transform, context, notes } = exchange({ tools: [READ] });
    const body = { choices: [{ index: 0, message: { role: "assistant", content, tool_calls: [{ id: "x", type: "function", function: { name: "read", arguments: "{}" } }] }, finish_reason: "tool_calls" }] };
    transform.response(body, context);
    assert.equal(body.choices[0].message.content, kept);
    assert.equal(body.choices[0].message.tool_calls.length, 1);
    assert.equal(notes.length, kept === null ? 1 : 0);
  }
});
