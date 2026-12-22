import assert from "node:assert/strict";
import { test } from "node:test";
import { classify, CONTENT_FILTER_CODE, CONTENT_FILTER_TEXT, decide, EMPTY_CODE, INCOMPLETE_RESPONSE_TEXT, REASONING_ONLY_TEXT, rewrittenFinish } from "./rules.mjs";

const written = (text = "", reasoning = "", calls = 0, usage = null) => ({ text, reasoning, calls, usage });
const error = (message, code = "PI_AI_ERROR") => ({ kind: "error", failure: { message, code } });

test("the texts are Kilo Code's, word for word", () => {
  assert.equal(CONTENT_FILTER_TEXT, "The response was blocked by the provider's content filter");
  assert.equal(INCOMPLETE_RESPONSE_TEXT, "The provider repeatedly ended the response before returning usable output.");
});

test("a content filter finish is filtered, whatever the reply wrote", () => {
  assert.equal(classify(error("Provider finish_reason: content_filter"), written("Some")), "filtered");
});

test("a reply with no usable output is empty: no content, or no finish reason and nothing usable", () => {
  assert.equal(classify(error("model returned no content", EMPTY_CODE), written()), "empty");
  assert.equal(classify(error("Stream ended without finish_reason", "TRANSPORT"), written()), "empty");
  assert.equal(classify(error("Provider finish_reason: weird"), written("", "thinking", 0, { inputTokens: 5, outputTokens: 5 })), "empty");
  // Usage with no thought means the model did spend its turn on something the adapter did not show: not Kilo's replayable.
  assert.equal(classify(error("Stream ended without finish_reason", "TRANSPORT"), written("", "", 0, { inputTokens: 5, outputTokens: 5 })), "ok");
  assert.equal(classify(error("Stream ended without finish_reason", "TRANSPORT"), written("Half")), "ok");
  assert.equal(classify(error("connection reset", "TRANSPORT"), written()), "ok");
});

test("a clean stop with only a thought is reasoning-only; a cut one, or one with an answer, is not", () => {
  assert.equal(classify({ kind: "stop" }, written("", "the answer is 4")), "reasoning-only");
  assert.equal(classify({ kind: "max-tokens" }, written("", "the answer is 4")), "ok");
  assert.equal(classify({ kind: "stop" }, written("4", "the answer is 4")), "ok");
  assert.equal(classify({ kind: "tool-calls" }, written("", "t", 1)), "ok");
});

test("the finish is rewritten with this feature's codes", () => {
  assert.deepEqual(rewrittenFinish(error("x"), "filtered", "accept"), { kind: "error", failure: { message: CONTENT_FILTER_TEXT, code: CONTENT_FILTER_CODE } });
  assert.deepEqual(rewrittenFinish(error("Stream ended without finish_reason"), "empty", "accept"), { kind: "error", failure: { message: "Stream ended without finish_reason", code: EMPTY_CODE } });
  assert.equal(rewrittenFinish(error("none", EMPTY_CODE), "empty", "accept"), null);
  assert.deepEqual(rewrittenFinish({ kind: "stop" }, "reasoning-only", "retry"), { kind: "error", failure: { message: REASONING_ONLY_TEXT, code: EMPTY_CODE } });
  assert.equal(rewrittenFinish({ kind: "stop" }, "reasoning-only", "accept"), null);
  assert.equal(rewrittenFinish({ kind: "stop" }, "ok", "retry"), null);
});

test("an empty reply is retried while retries are left; the filter ends; other failures pass", () => {
  assert.deepEqual(decide({ code: EMPTY_CODE }, 0, 2), { kind: "retry", retry: 1 });
  assert.deepEqual(decide({ code: EMPTY_CODE }, 2, 2), { kind: "give-up" });
  assert.deepEqual(decide({ code: EMPTY_CODE }, 5000, null), { kind: "retry", retry: 5001 }, "no limit never gives up");
  assert.deepEqual(decide({ code: CONTENT_FILTER_CODE }, 0, 2), { kind: "end" });
  assert.deepEqual(decide({ code: "TRANSPORT" }, 0, 2), { kind: "pass" });
});
