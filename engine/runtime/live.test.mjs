import assert from "node:assert/strict";
import { test } from "node:test";
import { createDeltaJoiner, deltaOf } from "./live.mjs";

test("stream chunks become text, reasoning, and tool deltas; other chunks carry none", () => {
  assert.deepEqual(deltaOf({ type: "text-delta", text: "a" }), { kind: "text", text: "a" });
  assert.deepEqual(deltaOf({ type: "reasoning-delta", text: "b" }), { kind: "reasoning", text: "b" });
  assert.deepEqual(deltaOf({ type: "tool-call-delta", id: 1, name: "read", argumentsDelta: "{" }), { kind: "tool", text: "{", tool: { id: "1", name: "read" } });
  assert.equal(deltaOf({ type: "usage" }), null);
});

test("consecutive deltas of one kind are joined, and a new kind starts a new piece", () => {
  const joiner = createDeltaJoiner();
  joiner.add({ kind: "reasoning", text: "Think" });
  joiner.add({ kind: "reasoning", text: "ing." });
  joiner.add({ kind: "text", text: "An" });
  joiner.add({ kind: "text", text: "swer" });
  assert.deepEqual(joiner.take(), [{ kind: "reasoning", text: "Thinking." }, { kind: "text", text: "Answer" }]);
  assert.deepEqual(joiner.take(), []);
});

test("deltas of two tool calls stay apart, and a later name fills the first", () => {
  const joiner = createDeltaJoiner();
  joiner.add({ kind: "tool", text: "{\"a\"", tool: { id: "1", name: "" } });
  joiner.add({ kind: "tool", text: ":1}", tool: { id: "1", name: "read" } });
  joiner.add({ kind: "tool", text: "{}", tool: { id: "2", name: "glob" } });
  assert.deepEqual(joiner.take(), [{ kind: "tool", text: "{\"a\":1}", tool: { id: "1", name: "read" } }, { kind: "tool", text: "{}", tool: { id: "2", name: "glob" } }]);
});
