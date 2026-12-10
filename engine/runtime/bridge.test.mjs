import assert from "node:assert/strict";
import { test } from "node:test";
import { mergeRequestFields } from "./bridge.mjs";

test("request fields set again move last, and object fields merge one level deep", () => {
  const first = mergeRequestFields(undefined, { toolChoice: "auto", sampling: { topK: 20, minP: 0 }, dropTools: false });
  const merged = mergeRequestFields(first, { sampling: { minP: 0.05 }, toolChoice: "none" });
  assert.deepEqual(merged, { dropTools: false, sampling: { topK: 20, minP: 0.05 }, toolChoice: "none" });
  assert.deepEqual(Object.keys(merged), ["dropTools", "sampling", "toolChoice"]);
  assert.deepEqual(mergeRequestFields({ stop: ["a"] }, { stop: ["b"] }), { stop: ["b"] });
});
