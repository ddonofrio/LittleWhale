import assert from "node:assert/strict";
import { test } from "node:test";
import { applyReceipts, compactedArguments, COMPLETED_NEUTRAL_PHRASE, COMPLETED_PHRASE, digestOf, elidedCalls, phraseKind, receiptField, receiptRefusal, REFUSED_PHRASE } from "./rules.mjs";

const write = (content, extra = {}) => JSON.stringify({ file_path: "notes/a.md", content, ...extra });

test("a completed write's large content becomes a receipt naming its path, and the path stays", () => {
  const out = JSON.parse(compactedArguments(write("x".repeat(5000)), COMPLETED_PHRASE));
  assert.equal(out.file_path, "notes/a.md");
  assert.equal(out.content, "<5000 chars of arguments you sent, already written to notes/a.md; elided to save room. Not tool output; the file on disk holds it.>");
});

test("arguments under 1024 characters in all are left whole", () => {
  assert.equal(compactedArguments(write("x".repeat(780)), COMPLETED_PHRASE), null);
});

test("a refused call takes the refused receipt with its 110-character floor and no total floor", () => {
  const out = JSON.parse(compactedArguments(JSON.stringify({ command: "y".repeat(400) }), REFUSED_PHRASE));
  assert.equal(out.command, `<400 chars ${REFUSED_PHRASE}>`);
});

test("an edit's old_string is described neutrally, and leaves at any depth are elided", () => {
  const out = JSON.parse(compactedArguments(JSON.stringify({ file_path: "a.js", edits: [{ old_string: "o".repeat(600), new_string: "n".repeat(600) }] }), COMPLETED_PHRASE));
  assert.match(out.edits[0].old_string, new RegExp(`^<600 chars ${COMPLETED_NEUTRAL_PHRASE.replace(/[.;]/g, "\\$&")}>$`));
  assert.match(out.edits[0].new_string, /already written to a\.js/);
});

test("arguments that are not JSON get a size-only receipt", () => {
  const out = JSON.parse(compactedArguments("{not json " + "z".repeat(2000), COMPLETED_NEUTRAL_PHRASE));
  assert.match(Object.values(out)[0], /^2010 chars of arguments you sent, elided to save room/);
});

test("a receipt is found anywhere in later arguments, but an edit's old_string may hold one", () => {
  const receipt = `<5000 chars ${COMPLETED_PHRASE.replace("{where}", " to a.md")}>`;
  assert.equal(receiptField({ file_path: "a.md", content: receipt }), "content");
  assert.equal(receiptField({ edits: [{ new_string: receipt }] }), "edits[0].new_string");
  assert.equal(receiptField({ old_string: receipt, new_string: "fine" }, "", ["old_string"]), null);
  assert.equal(receiptField({ content: "real text" }), null);
  assert.equal(receiptRefusal("write", "content"), "write 'content' is a placeholder that stood in for earlier arguments to save room, not content, so nothing ran. Write the actual content out in full.");
});

test("an answer decides the receipt: refused, a proven write, or neutral", () => {
  assert.equal(phraseKind("write", [{ type: "text", text: "write was refused: outside the folder" }]), "r");
  assert.equal(phraseKind("write", [{ type: "text", text: "Wrote 5000 bytes to notes/a.md" }]), "c");
  assert.equal(phraseKind("write", [{ type: "text", text: "Error: no such file" }]), "n");
  assert.equal(phraseKind("bash", [{ type: "text", text: "ok" }]), "n");
});

test("only answered calls before the elision point get receipts", () => {
  const big = write("x".repeat(3000));
  const items = [
    { seq: 1, message: { role: "assistant", content: [{ type: "tool-call", id: "a", name: "write", arguments: big }] } },
    { seq: 2, message: { role: "tool", toolCallId: "a", content: [{ type: "text", text: "Wrote it." }] } },
    { seq: 3, message: { role: "assistant", content: [{ type: "tool-call", id: "b", name: "write", arguments: big }] } },
    { seq: 4, message: { role: "tool", toolCallId: "b", content: [{ type: "text", text: "Wrote it." }] } },
    { seq: 5, message: { role: "assistant", content: [{ type: "tool-call", id: "c", name: "write", arguments: big }] } },
  ];
  const calls = elidedCalls(items, 4);
  assert.deepEqual([...calls.keys()], ["a", "b"]);
  assert.equal(calls.get("a").kind, "c");
  assert.equal(elidedCalls(items, 2).size, 1);
});

test("the gateway puts the same receipt in every request, and only on arguments whose digest matches", () => {
  const args = write("x".repeat(3000));
  const body = { messages: [{ role: "assistant", tool_calls: [{ id: "a", type: "function", function: { name: "write", arguments: args } }, { id: "b", type: "function", function: { name: "write", arguments: args } }] }] };
  const calls = { a: { d: digestOf(args), p: "c" }, b: { d: "0000000000000000", p: "c" } };
  const once = applyReceipts(body, calls);
  const twice = applyReceipts(body, calls);
  assert.deepEqual(once, twice);
  assert.equal(once.messages[0].tool_calls[0].function.arguments, compactedArguments(args, COMPLETED_PHRASE));
  assert.equal(once.messages[0].tool_calls[1].function.arguments, args);
});
