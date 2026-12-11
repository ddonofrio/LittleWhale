import assert from "node:assert/strict";
import { test } from "node:test";
import { callIndex, runsAlone, skippedText } from "./rule.mjs";

const assistant = (...ids) => ({ role: "assistant", content: [{ type: "text", text: "x" }, ...ids.map((id) => ({ type: "tool-call", id, name: "read" }))] });

test("a call's index is its place among the tool calls of the last assistant message", () => {
  const messages = [assistant("old"), { role: "tool" }, assistant("a", "b", "c"), { role: "tool" }];
  assert.equal(callIndex(messages, "a"), 0);
  assert.equal(callIndex(messages, "c"), 2);
  assert.equal(callIndex(messages, "old"), -1);
  assert.equal(callIndex([], "a"), -1);
});

test("only the first call of a step runs alone; a call the step does not hold is not the rule's", () => {
  assert.equal(runsAlone(0), true);
  assert.equal(runsAlone(1), false);
  assert.equal(runsAlone(-1), true);
});

test("a skipped call's note is Unsloth Studio's over-cap note for one call, naming it with compact arguments", () => {
  assert.equal(
    skippedText("read", { file_path: "a.txt", limit: 2 }),
    '1 more tool call(s) in this batch were not executed because at most 1 tool calls run per turn: read {"file_path":"a.txt","limit":2}. Call them again if you still need their results, and do not describe results you did not receive.',
  );
  assert.match(skippedText("bash", "not json"), /: bash not json\./);
});
