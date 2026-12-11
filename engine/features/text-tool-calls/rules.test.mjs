// The text-tool-calls rules: which calls found in text run, their arguments, ids, notes, and rejections.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  argumentsText,
  constrainingFormat,
  isToolParseRejection,
  markerlessNames,
  NOTE_TEXT_LIMIT,
  overLimitText,
  promotable,
  promotedNote,
  TEXT_CALL_PREFIX,
  textCallId,
} from "./rules.mjs";

const offered = new Set(["read", "bash", "mcp__git__status"]);

test("only offered names are promoted, and a markerless form never calls an execution-class or MCP tool", () => {
  assert.equal(promotable({ name: "read", markerless: true }, offered), true);
  assert.equal(promotable({ name: "bash", markerless: false }, offered), true);
  assert.equal(promotable({ name: "bash", markerless: true }, offered), false);
  assert.equal(promotable({ name: "mcp__git__status", markerless: true }, offered), false);
  assert.equal(promotable({ name: "Read", markerless: false }, offered), false);
  assert.deepEqual(markerlessNames(offered), ["read"]);
});

test("arguments found as text are typed by the schema, and a string stays as written", () => {
  const parameters = { type: "object", properties: { limit: { type: "integer" }, all: { type: "boolean" }, file_path: { type: "string" } } };
  assert.deepEqual(JSON.parse(argumentsText({ limit: "5", all: "true", file_path: "a" }, parameters)), { limit: 5, all: true, file_path: "a" });
  assert.equal(argumentsText('{"x": 1}', parameters), '{"x": 1}');
});

test("text call ids carry their prefix and differ", () => {
  const a = textCallId();
  assert.ok(a.startsWith(TEXT_CALL_PREFIX));
  assert.notEqual(a, textCallId());
});

test("the promotion notice names the tools and quotes the text up to its limit", () => {
  assert.match(promotedNote(["read"], "x"), /a tool call as text, which was turned into a call of read\. The text was: x$/);
  assert.match(promotedNote(["read", "read"], "x"), /2 tool calls as text.*calls of read\./);
  assert.ok(promotedNote(["read"], "y".repeat(NOTE_TEXT_LIMIT + 10)).endsWith("…"));
});

test("the over-limit note names every skipped call (Unsloth's text)", () => {
  assert.equal(
    overLimitText([{ name: "read", arguments: '{"file_path":"a"}' }, { name: "glob", arguments: '{"pattern":"*"}' }], 8),
    '2 more tool call(s) in this batch were not executed because at most 8 tool calls run per turn: read {"file_path":"a"}; glob {"pattern":"*"}. Call them again if you still need their results, and do not describe results you did not receive.',
  );
});

test("a server's tool-call parse failure is recognized inside the runtime's wrapping", () => {
  assert.equal(isToolParseRejection({ message: '500: {"error":{"message":"Failed to parse input at pos 12: <tool_call>"}}' }), true);
  assert.equal(isToolParseRejection({ message: "The model produced output that does not match the expected format" }), true);
  assert.equal(isToolParseRejection({ message: "Failed to parse tool call arguments as JSON" }), true);
  assert.equal(isToolParseRejection({ message: "500: server overloaded" }), false);
  assert.equal(isToolParseRejection(undefined), false);
});

test("a JSON response format constrains the answer", () => {
  assert.equal(constrainingFormat({ type: "json_object" }), true);
  assert.equal(constrainingFormat({ type: "json_schema", json_schema: {} }), true);
  assert.equal(constrainingFormat({ type: "text" }), false);
  assert.equal(constrainingFormat(undefined), false);
});
