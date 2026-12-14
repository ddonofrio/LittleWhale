import assert from "node:assert/strict";
import { test } from "node:test";
import { isFailed, overShare, reminderText, rulesAt, WHEN } from "./rules.mjs";

const rule = (when, text, tool = "", percent = 0) => ({ when, text, tool, percent });

test("the moments are the five a rule may name", () => {
  assert.deepEqual(WHEN, ["session-start", "after-tool", "after-tool-error", "steps-left", "context-over"]);
});

test("a moment takes the rules that name it, in their order", () => {
  const rules = [rule("session-start", "A"), rule("steps-left", "B"), rule("session-start", "C")];
  assert.deepEqual(rulesAt(rules, "session-start").map((item) => item.text), ["A", "C"]);
  assert.deepEqual(rulesAt(rules, "context-over"), []);
});

test("after a tool, a rule takes the calls of its tool, and an empty tool takes every call", () => {
  const rules = [rule("after-tool", "read only", "read"), rule("after-tool", "every tool"), rule("after-tool-error", "failed read", "read")];
  assert.deepEqual(rulesAt(rules, "after-tool", { tool: "read" }).map((item) => item.text), ["read only", "every tool"]);
  assert.deepEqual(rulesAt(rules, "after-tool", { tool: "grep" }).map((item) => item.text), ["every tool"]);
  assert.deepEqual(rulesAt(rules, "after-tool-error", { tool: "grep" }), []);
});

test("the texts of a moment are joined by a blank line, and a blank text adds nothing", () => {
  assert.equal(reminderText([rule("after-tool", " First. "), rule("after-tool", "  "), rule("after-tool", "Second.")]), "First.\n\nSecond.");
  assert.equal(reminderText([rule("after-tool", "")]), "");
});

test("a context is over a share only past it, and never with an unknown window", () => {
  assert.equal(overShare({ measured: 501, window: 1000, percent: 50 }), true);
  assert.equal(overShare({ measured: 500, window: 1000, percent: 50 }), false);
  assert.equal(overShare({ measured: 1, window: 1000, percent: 0 }), true);
  assert.equal(overShare({ measured: 999999, window: null, percent: 10 }), false);
});

test("a failed call is a result marked as an error", () => {
  assert.equal(isFailed({ isError: true, content: [] }), true);
  assert.equal(isFailed({ content: [{ type: "text", text: "Error: missing" }] }), false);
  assert.equal(isFailed(undefined), false);
});
