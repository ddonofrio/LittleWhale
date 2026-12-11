import assert from "node:assert/strict";
import { test } from "node:test";
import { cutThoughtNote, DSH_OVERFLOW_CODE, isOverflow, refitTarget, requestBytes, thresholdOf } from "./rules.mjs";

test("an overflow is DeepSeek Harness's code or a provider's pattern, never a rate limit", () => {
  assert.equal(isOverflow({ code: DSH_OVERFLOW_CODE, message: "" }), true);
  assert.equal(isOverflow({ message: "This model's maximum context length is 8192 tokens. However, your messages resulted in 9000 tokens." }), true);
  assert.equal(isOverflow({ message: "prompt is too long: 213462 tokens > 200000 maximum" }), true);
  assert.equal(isOverflow({ status: 429, message: "maximum context length is 10 tokens" }), false);
  assert.equal(isOverflow({ message: "Rate limit reached: too many tokens per minute" }), false);
  assert.equal(isOverflow({ message: "The server had an error." }), false);
});

test("the threshold is a share of the window, never above the budget", () => {
  assert.equal(thresholdOf({ window: 2000, budget: 1600 }, 80), 1600);
  assert.equal(thresholdOf({ window: 2000, budget: 1600 }, 100), 1600);
  assert.equal(thresholdOf({ window: 2000, budget: 1900 }, 50), 1000);
});

test("after an overflow a drop aims at half the prompt when the error names its counts, else 60%", () => {
  assert.equal(refitTarget("maximum context length is 1000 tokens. However, your messages resulted in 1200 tokens.", 1000), 500);
  assert.equal(refitTarget("context_length_exceeded", 1000), 600);
});

test("a request's bytes count its messages and tools as UTF-8", () => {
  const small = requestBytes({ messages: [{ role: "user", content: "a" }] });
  assert.equal(requestBytes({ messages: [{ role: "user", content: "é" }] }) - small, 1);
  assert.ok(requestBytes({ messages: [], tools: [{ name: "read" }] }) > requestBytes({ messages: [] }));
});

test("the cut-thought note names where the thought can be found, or none", () => {
  assert.equal(cutThoughtNote(false, null), "The previous model stopped thinking before it answered. Continue the work and answer the user's request.");
  assert.equal(cutThoughtNote(true, "/t/x.md"), 'The previous model stopped thinking, so re-check via knowledge_search (scope "conversation") or read the transcript at /t/x.md and continue work.');
});
