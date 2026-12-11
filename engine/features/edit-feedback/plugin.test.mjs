import assert from "node:assert/strict";
import { test } from "node:test";
import { withText } from "./plugin.mjs";

test("feedback is appended to the result's last text block", () => {
  const result = { content: [{ type: "text", text: "Updated." }, { type: "image", data: "x" }] };
  assert.deepEqual(withText(undefined, result, "\n\nmore"), { kind: "accept", content: [{ type: "text", text: "Updated.\n\nmore" }, { type: "image", data: "x" }] });
});

test("feedback is a text block of its own when the result has none", () => {
  assert.deepEqual(withText({ kind: "accept", content: [] }, {}, "\n\nmore"), { kind: "accept", content: [{ type: "text", text: "more" }] });
});
