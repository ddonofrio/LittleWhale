import assert from "node:assert/strict";
import { test } from "node:test";
import { attachmentBlock, attachmentName, filesProblem } from "./attachments.mjs";

test("a file is sent as one text block in the attachment wrapper", () => {
  assert.deepEqual(attachmentBlock({ name: "notes.md", text: "line one\nline two" }), { type: "text", text: "<attachment name=notes.md>\nline one\nline two\n</attachment>" });
});

test("a name cannot break the wrapper", () => {
  assert.equal(attachmentName("a>b\nc.txt"), "a b c.txt");
});

test("files that cannot be sent are named with what is wrong", () => {
  assert.equal(filesProblem(undefined), null);
  assert.equal(filesProblem([{ name: "a.txt", text: "" }]), null);
  assert.match(filesProblem("a.txt"), /must be a list/);
  assert.match(filesProblem([{ name: "", text: "x" }]), /needs a name/);
  assert.match(filesProblem([{ name: "a.pdf", data: "..." }]), /needs its text/);
});
