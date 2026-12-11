import assert from "node:assert/strict";
import { test } from "node:test";
import { budgetMs, timeoutResult, TOOL_TIMEOUT } from "./rule.mjs";

test("a call may run the smaller of the harness's limit and the tool's own", () => {
  assert.equal(budgetMs(300, undefined), 300_000);
  assert.equal(budgetMs(300, 2_000), 2_000);
  assert.equal(budgetMs(1, 60_000), 1_000);
});

test("without a harness limit the tool's own applies, and without either there is none", () => {
  assert.equal(budgetMs(null, 2_000), 2_000);
  assert.equal(budgetMs(null, undefined), null);
  assert.equal(budgetMs(undefined, undefined), null);
});

test("the timed-out result is DeepSeek Harness's error with the code TOOL_TIMEOUT", () => {
  assert.deepEqual(timeoutResult(1500), {
    content: [{ type: "text", text: "Error: tool call timed out after 1500ms" }],
    isError: true,
    error: { message: "tool call timed out after 1500ms", info: { name: "ToolTimeoutError", code: TOOL_TIMEOUT } },
  });
});
