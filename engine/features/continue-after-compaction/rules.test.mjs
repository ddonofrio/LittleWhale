import assert from "node:assert/strict";
import { test } from "node:test";
import { needsContinue } from "./rules.mjs";

const reminder = { role: "user", source: { kind: "runtime-context" } };

test("a step needs the continue message when nothing of the user's enters and the conversation ends with a marker", () => {
  assert.equal(needsContinue({ entering: [], ending: { role: "user", marker: true } }), true);
  assert.equal(needsContinue({ entering: [reminder], ending: { role: "user", marker: true } }), true);
  assert.equal(needsContinue({ entering: [{ role: "user", source: { kind: "user" } }], ending: { role: "user", marker: true } }), false);
  assert.equal(needsContinue({ entering: [], ending: { role: "tool", marker: false } }), false);
  assert.equal(needsContinue({ entering: [], ending: { role: "user", marker: false } }), false);
});
