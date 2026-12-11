import assert from "node:assert/strict";
import { test } from "node:test";
import { appendText, isNoticeResult, NOTICE_INFO_NAME, placementOf, resultText, withNotice } from "./notices.mjs";

const message = (text) => ({ role: "user", content: [{ type: "text", text }] });
const result = { content: [{ type: "text", text: "Error: missing" }], isError: true };

test("a definition's placement is nudges.noticePlacement, tool-result when unset", () => {
  assert.equal(placementOf({ options: { nudges: { noticePlacement: "user-message" } } }), "user-message");
  assert.equal(placementOf({ options: {} }), "tool-result");
});

test("text is appended to the last text block, or as a block of its own", () => {
  assert.deepEqual(appendText([{ type: "text", text: "a" }], "\n\nb"), [{ type: "text", text: "a\n\nb" }]);
  assert.deepEqual(appendText([{ type: "image" }], "\n\nb"), [{ type: "image" }, { type: "text", text: "b" }]);
  assert.deepEqual(appendText([], "\n\nb"), [{ type: "text", text: "b" }]);
});

test("under tool-result, a notice is appended to the result the model reads", () => {
  const decision = withNotice({ decision: { kind: "accept" }, result, text: "\n\nTry again.", placement: "tool-result", message });
  assert.deepEqual(decision, { kind: "accept", content: [{ type: "text", text: "Error: missing\n\nTry again." }] });
  assert.equal(resultText(decision, result), "Error: missing\n\nTry again.");
});

test("under tool-result, a notice follows content an inner listener already replaced, or a block's feedback", () => {
  const replaced = withNotice({ decision: { kind: "accept", content: [{ type: "text", text: "cut" }] }, result, text: "\n\nX", placement: "tool-result", message });
  assert.equal(resultText(replaced, result), "cut\n\nX");
  const blocked = withNotice({ decision: { kind: "block", feedback: [{ type: "text", text: "no" }] }, result, text: "\n\nX", placement: "tool-result", message });
  assert.deepEqual(blocked, { kind: "block", feedback: [{ type: "text", text: "no\n\nX" }] });
});

test("under user-message, a notice is a user message of its own, after any earlier ones", () => {
  const decision = withNotice({ decision: { kind: "accept", additionalContexts: [message("first")] }, result, text: "\n\nTry again.", placement: "user-message", message });
  assert.deepEqual(decision, { kind: "accept", additionalContexts: [message("first"), message("Try again.")] });
});

test("a refusal named with the notice name is a harness notice", () => {
  assert.equal(isNoticeResult({ isError: true, error: { info: { name: NOTICE_INFO_NAME, code: "DUPLICATE_CALL" } } }), true);
  assert.equal(isNoticeResult(result), false);
});
