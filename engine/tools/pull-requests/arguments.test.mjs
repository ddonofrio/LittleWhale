import assert from "node:assert/strict";
import { test } from "node:test";
import { BODY_LENGTH, createArguments, listArguments, readArguments, TITLE_LENGTH } from "./arguments.mjs";

const refused = (fn, pattern) => assert.throws(fn, (error) => error.code === "INVALID_ARGUMENTS" && pattern.test(error.message));

test("a title and a body are taken, trimmed", () => {
  assert.deepEqual(createArguments({ title: "  Add tests ", body: "\nWhy and how.\n" }), { title: "Add tests", body: "Why and how." });
});

test("a missing, empty, long, or multi-line title is refused with what to send", () => {
  refused(() => createArguments({ body: "x" }), /^title is required: one line/);
  refused(() => createArguments({ title: "   ", body: "x" }), /^title is required/);
  refused(() => createArguments({ title: 3, body: "x" }), /^title must be text/);
  refused(() => createArguments({ title: "a\nb", body: "x" }), /^title must be one line/);
  refused(() => createArguments({ title: "a".repeat(TITLE_LENGTH + 1), body: "x" }), /^title is 201 characters long; keep it to 200/);
  assert.equal(createArguments({ title: "a".repeat(TITLE_LENGTH), body: "x" }).title.length, TITLE_LENGTH);
});

test("a missing, empty, or long body is refused with what to send", () => {
  refused(() => createArguments({ title: "x" }), /^body is required: the problem, what changed, and how it was tested\./);
  refused(() => createArguments({ title: "x", body: " \n" }), /^body is required/);
  refused(() => createArguments({ title: "x", body: "a".repeat(BODY_LENGTH + 1) }), /^body is 20001 characters long; keep it to 20000/);
});

test("a list's state defaults to open, and another word is refused", () => {
  assert.deepEqual(listArguments({}), { state: "open" });
  assert.deepEqual(listArguments(undefined), { state: "open" });
  assert.deepEqual(listArguments({ state: "all" }), { state: "all" });
  refused(() => listArguments({ state: "draft" }), /^state must be one of open, merged, closed, all; it is "draft"\./);
});

test("a read's number is a whole number of 1 or more", () => {
  assert.deepEqual(readArguments({ number: 3 }), { number: 3 });
  assert.deepEqual(readArguments({ number: "12" }), { number: 12 });
  refused(() => readArguments({}), /^number is required: the number of a pull request, such as 12, from pull_request_list\./);
  refused(() => readArguments({ number: 0 }), /^number must be a whole number of 1 or more/);
  refused(() => readArguments({ number: "#4x" }), /^number must be a whole number/);
});

test("a title or a body holding a control character is refused, before it reaches git", () => {
  refused(() => createArguments({ title: "Add a\u0000b", body: "x" }), /^title holds a control character; write it as plain text on one line\.$/);
  refused(() => createArguments({ title: "Add\ta", body: "x" }), /^title holds a control character/);
  refused(() => createArguments({ title: "Add a", body: "Why\u0000." }), /^body holds a control character other than a line break or a tab; write it as plain text\.$/);
  assert.deepEqual(createArguments({ title: "Add a", body: "Why.\n\n\tIndented.\r\nDone." }), { title: "Add a", body: "Why.\n\n\tIndented.\r\nDone." });
});
