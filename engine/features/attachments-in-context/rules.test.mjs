import assert from "node:assert/strict";
import { test } from "node:test";
import { cutAttachment, inlineNote, keepChars, parseAttachment, pastedTextFileName, pathNote, render, safeFileName, wrapper } from "./rules.mjs";

const lines = (count) => Array.from({ length: count }, (_, index) => `line ${index + 1}`).join("\n");

test("a file reads inline, with the note naming its path, or as the note alone", () => {
  const file = { name: "notes.md", path: "attachments/notes.md", text: "hello" };
  assert.equal(render(file, "inline"), "<attachment name=notes.md>\nhello\n</attachment>");
  assert.equal(render(file, "inlineWithPathNote"), `[notes.md: its text is below, so answer from it. The read tool has the file at path = "attachments/notes.md"]\n<attachment name=notes.md>\nhello\n</attachment>`);
  assert.equal(render(file, "pathNote"), `[notes.md is saved at attachments/notes.md in your folder; open it with the read tool, where path = "attachments/notes.md"]`);
});

test("a long paste is wrapped with its size, named by its first line", () => {
  assert.equal(wrapper({ name: "a.txt", text: "héllo", pasted: true }), "<pasted_text name=a.txt bytes=6>\nhéllo\n</pasted_text>");
  assert.equal(pastedTextFileName("\n\n  Quarterly report: sales by region and month\nmore"), "Quarterly report sales by.txt");
  assert.equal(pastedTextFileName("   "), "Pasted text.txt");
  assert.equal(safeFileName("../a/b?.txt"), "a b .txt");
});

test("an attachment block is read back whether rendered with a note or not", () => {
  const parts = parseAttachment(`${inlineNote("a.md", "attachments/a.md")}\n<attachment name=a.md>\nx\ny\n</attachment>`);
  assert.deepEqual([parts.tag, parts.name, parts.body], ["attachment", "a.md", "x\ny"]);
  assert.equal(parseAttachment(pathNote("a.md", "attachments/a.md")), null);
  assert.equal(parseAttachment("plain words"), null);
  assert.equal(parseAttachment("<pasted_text name=p.txt bytes=3>\nabc\n</pasted_text>").bytes, " bytes=3");
});

test("a cut keeps whole lines and says how many of all are above, or leaves only the path", () => {
  const text = wrapper({ name: "big.txt", text: lines(100) });
  const cut = cutAttachment(text, { keepChars: 30, excerpt: true, path: "attachments/big.txt" });
  assert.equal(cut, `<attachment name=big.txt>\nline 1\nline 2\nline 3\nline 4\n</attachment>\n[big.txt is too long for the context window: only its first 4 of 100 lines are above. The whole file is at path = "attachments/big.txt" in your folder, so read the part you need with the read tool instead of answering from this excerpt.]`);
  assert.equal(cutAttachment(text, { keepChars: 30, excerpt: false, path: "attachments/big.txt" }), `[big.txt (100 lines) is too long for the context window to show. The whole file is at path = "attachments/big.txt" in your folder, so read the part you need with the read tool.]`);
  assert.equal(cutAttachment(text, { keepChars: 100000, excerpt: true, path: "p" }), text);
  // An excerpt is not cut again, but an older one shrinks to its path, counting the whole file's lines.
  assert.equal(parseAttachment(cut).total, 100);
  assert.equal(cutAttachment(cut, { keepChars: 10, excerpt: true, path: "p" }), cut);
  assert.match(cutAttachment(cut, { keepChars: 0, excerpt: false, path: "p" }), /^\[big\.txt \(100 lines\) is too long/);
});

test("the kept length is the largest that fits, within the search step", () => {
  const kept = keepChars(100000, 1000, (chars) => chars <= 5000);
  assert.ok(kept <= 5000 && kept > 5000 - 64, String(kept));
  assert.equal(keepChars(100000, 1000, () => false), 0);
});
