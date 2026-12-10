import assert from "node:assert/strict";
import { test } from "node:test";
import { covers, EXPIRED_TEXT, feedbackText, NO_ANSWERER_TEXT, offeredChoices, outcomeOf, REJECTED_TEXT, savedRules } from "./rules.mjs";

const OPTIONS = { alwaysScope: "environment", noAnswererBehavior: "reject", rejectCancelsPending: true };

test("the offered choices follow approvalChoices, drop always when nothing would be saved, and always keep reject", () => {
  const all = ["once", "always", "reject", "reject-with-feedback", "allow-rest-full"];
  assert.deepEqual(offeredChoices(all, { always: ["rm a"] }), { choices: ["once", "always", "allow-rest-full", "reject"], feedback: true });
  assert.deepEqual(offeredChoices(all, { always: [] }), { choices: ["once", "allow-rest-full", "reject"], feedback: true });
  assert.deepEqual(offeredChoices(["once", "always"], null), { choices: ["once", "reject"], feedback: false });
  assert.deepEqual(offeredChoices([], null), { choices: ["reject"], feedback: false });
  assert.deepEqual(offeredChoices(["reject-with-feedback", "bogus"], null), { choices: ["reject"], feedback: true });
});

test("once and always allow the call; always saves for the answer's time or the configured one", () => {
  assert.equal(outcomeOf({ outcome: "answered", choice: "once" }, OPTIONS).outcome, "allowed-once");
  assert.equal(outcomeOf({ outcome: "answered", choice: "once" }, OPTIONS).saves, "once");
  assert.equal(outcomeOf({ outcome: "answered", choice: "always" }, OPTIONS).saves, "environment");
  assert.equal(outcomeOf({ outcome: "answered", choice: "always", lasts: "turn" }, OPTIONS).saves, "turn");
  assert.equal(outcomeOf({ outcome: "answered", choice: "allow-rest-full" }, OPTIONS).saves, "rest");
});

test("a rejection reads Kilo Code's text, with the feedback when given; only a plain one may end the turn", () => {
  const plain = outcomeOf({ outcome: "answered", choice: "reject" }, OPTIONS);
  assert.deepEqual(plain, { outcome: "rejected", text: REJECTED_TEXT, saves: "none", plainReject: true, cascade: true });
  assert.equal(REJECTED_TEXT, "The user rejected permission to use this specific tool call.");
  const said = outcomeOf({ outcome: "answered", choice: "reject", feedback: " use npm instead " }, { ...OPTIONS, rejectCancelsPending: false });
  assert.deepEqual(said, { outcome: "rejected", text: feedbackText("use npm instead"), saves: "none", plainReject: false, cascade: false });
  assert.equal(feedbackText("x"), "The user rejected permission to use this specific tool call with the following feedback: x");
});

test("an expired approval is a rejection with Unsloth Studio's text", () => {
  assert.deepEqual(outcomeOf({ outcome: "expired" }, OPTIONS), { outcome: "rejected", text: EXPIRED_TEXT, saves: "none", plainReject: false, cascade: false });
  assert.equal(EXPIRED_TEXT, "This tool call was not run: nobody answered the approval request in time.");
});

test("with nobody to answer, the call is unavailable with its text, or runs under run-ungated", () => {
  assert.deepEqual(outcomeOf({ outcome: "unavailable" }, OPTIONS), { outcome: "unavailable", text: NO_ANSWERER_TEXT, saves: "none", plainReject: false, cascade: false });
  assert.equal(outcomeOf({ outcome: "unavailable" }, { ...OPTIONS, noAnswererBehavior: "run-ungated" }).outcome, "allowed-once");
  assert.equal(outcomeOf({ outcome: "cancelled" }, OPTIONS).outcome, "cancelled");
});

test("saved approvals cover a call when every subject matches a saved pattern under its permission", () => {
  const saved = savedRules("bash", ["npm test", "npm run *"]);
  assert.deepEqual(saved, [{ permission: "bash", pattern: "npm test" }, { permission: "bash", pattern: "npm run *" }]);
  assert.ok(covers(saved, "bash", ["npm test"]));
  assert.ok(covers(saved, "bash", ["npm run build"]));
  assert.ok(!covers(saved, "bash", ["npm test", "rm a"]));
  assert.ok(!covers(saved, "edit", ["npm test"]));
  assert.ok(!covers(saved, "bash", []));
});
