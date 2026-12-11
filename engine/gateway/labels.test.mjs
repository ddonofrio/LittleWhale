// The labels the runtime puts on each model request, read into the transform context.
import assert from "node:assert/strict";
import { test } from "node:test";
import { LABEL_HEADERS, readLabels } from "./labels.mjs";

const encode = (value) => Buffer.from(JSON.stringify(value), "utf8").toString("base64url");

test("well-formed labels are read into their fields", () => {
  const labels = readLabels({
    "x-littlewhale-session": "s-1",
    "x-littlewhale-turn": "3",
    "x-littlewhale-step": "0",
    "x-littlewhale-purpose": "compaction",
    "x-littlewhale-request": encode({ toolChoice: "none" }),
  });
  assert.deepEqual(labels, { session: "s-1", turn: 3, step: 0, purpose: "compaction", fields: { toolChoice: "none" }, malformed: [] });
});

test("a request with no labels has empty fields and nothing malformed", () => {
  assert.deepEqual(readLabels({}), { session: null, turn: null, step: null, purpose: null, fields: {}, malformed: [] });
});

test("a turn or step that is not a whole number is ignored and named", () => {
  const labels = readLabels({ "x-littlewhale-turn": "two", "x-littlewhale-step": "-1" });
  assert.equal(labels.turn, null);
  assert.equal(labels.step, null);
  assert.deepEqual(labels.malformed, ["x-littlewhale-turn", "x-littlewhale-step"]);
});

test("a request field set that is not base64url JSON of an object is ignored and named", () => {
  for (const value of ["%%%", encode([1, 2]), encode("text"), Buffer.from("{not json").toString("base64url")]) {
    const labels = readLabels({ "x-littlewhale-request": value });
    assert.deepEqual(labels.fields, {});
    assert.deepEqual(labels.malformed, ["x-littlewhale-request"]);
  }
});

test("an empty session or purpose, or a repeated label, is ignored and named", () => {
  const labels = readLabels({ "x-littlewhale-session": "", "x-littlewhale-purpose": ["a", "b"] });
  assert.equal(labels.session, null);
  assert.equal(labels.purpose, null);
  assert.deepEqual(labels.malformed, ["x-littlewhale-session", "x-littlewhale-purpose"]);
});

test("the label headers are the five the runtime sends", () => {
  assert.deepEqual(LABEL_HEADERS, ["x-littlewhale-session", "x-littlewhale-turn", "x-littlewhale-step", "x-littlewhale-purpose", "x-littlewhale-request"]);
});
