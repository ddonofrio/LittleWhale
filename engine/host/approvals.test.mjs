import assert from "node:assert/strict";
import { test } from "node:test";
import { answeredOutcome, approvalAnswerProblem, approvalFields, expiresAt, SDK_CHOICES } from "./approvals.mjs";

test("an approval expires after its seconds, and never without them", () => {
  assert.equal(expiresAt(0, 300), "1970-01-01T00:05:00.000Z");
  assert.equal(expiresAt(0, null), null);
  assert.equal(expiresAt(0, 0), null);
});

test("an approval's fields carry the call, what it names, what always saves, its choices, and its expiry", () => {
  const fields = approvalFields({ session: "s1", parent: null, agent: "lead", tool: "bash", call: "c1", reason: "r", permission: "bash", patterns: ["rm a"], always: ["rm a"], lasts: "environment", choices: ["once", "always", "reject"], feedback: true, key: "k" }, null);
  assert.deepEqual(fields, { session: "s1", parent: null, agent: "lead", tool: "bash", call: "c1", reason: "r", permission: "bash", patterns: ["rm a"], always: ["rm a"], lasts: "environment", choices: ["once", "always", "reject"], feedback: true, expiresAt: null });
  assert.deepEqual(approvalFields({}, null).choices, SDK_CHOICES);
});

test("an answer must be one of the offered choices; feedback only with reject when offered; lasts only with always", () => {
  const offer = { choices: ["once", "always", "reject"], feedback: true };
  assert.equal(approvalAnswerProblem(offer, { choice: "once" }), null);
  assert.equal(approvalAnswerProblem(offer, { choice: "reject", feedback: "use npm" }), null);
  assert.equal(approvalAnswerProblem(offer, { choice: "always", lasts: "turn" }), null);
  assert.match(approvalAnswerProblem(offer, { choice: "maybe" }), /once, always, reject/);
  assert.match(approvalAnswerProblem(offer, { choice: "once", feedback: "x" }), /feedback/);
  assert.match(approvalAnswerProblem({ ...offer, feedback: false }, { choice: "reject", feedback: "x" }), /feedback/);
  assert.match(approvalAnswerProblem(offer, { choice: "once", lasts: "turn" }), /lasts/);
  assert.match(approvalAnswerProblem(offer, { choice: "always", lasts: "forever" }), /lasts/);
  assert.match(approvalAnswerProblem({ choices: SDK_CHOICES, feedback: false }, { choice: "always" }), /once, reject/);
});

test("an answer closes the interaction as allowed or rejected", () => {
  assert.equal(answeredOutcome("once"), "allowed");
  assert.equal(answeredOutcome("always"), "allowed");
  assert.equal(answeredOutcome("allow-rest-full"), "allowed");
  assert.equal(answeredOutcome("reject"), "rejected");
});
