import assert from "node:assert/strict";
import { test } from "node:test";
import { CHUNK_OVERLAP, CHUNK_TOKENS, chunkText, estimateTokens, merge, SEPARATORS, split } from "./chunking.mjs";

test("a short text is one passage with its line range", () => {
  const [only, ...rest] = chunkText("Hello.\nSecond line.");
  assert.equal(rest.length, 0);
  assert.deepEqual(only, { index: 0, text: "Hello.\nSecond line.", tokens: 5, wholeTokens: 5, start: 0, end: 19, startLine: 1, endLine: 2 });
});

test("the separators are Unsloth Studio's, headings first, characters last; the caps are 500 tokens and 64 of overlap", () => {
  assert.deepEqual(SEPARATORS, ["\n# ", "\n## ", "\n### ", "\n\n", "\n", ". ", " ", ""]);
  assert.equal(CHUNK_TOKENS, 500);
  assert.equal(CHUNK_OVERLAP, 64);
  assert.equal(estimateTokens("abcde"), 2);
});

test("pieces split on separators join back to the text, each under the cap", () => {
  const text = `${"word ".repeat(30)}\n\n${"other ".repeat(30)}`;
  const pieces = split(text, SEPARATORS, 20);
  assert.equal(pieces.map((piece) => piece.text).join(""), text);
  assert.ok(pieces.every((piece) => piece.tokens <= 20));
});

test("merged passages stay under the cap and carry an overlap no larger than what the next piece leaves room for", () => {
  const pieces = Array.from({ length: 6 }, (_, index) => ({ text: `p${index} `.padEnd(40, "x"), tokens: 10 }));
  const starts = pieces.map((_, index) => index * 40);
  const chunks = merge(pieces, starts, 30, 10);
  assert.equal(chunks.length, 3);
  assert.ok(chunks[1].text.startsWith("p2"), "the second passage repeats the last piece of the first");
  assert.equal(chunks[1].start, 80);
});

test("a long text is cut into overlapping passages whose unique tokens add up to the text, with line numbers", () => {
  const lines = Array.from({ length: 400 }, (_, index) => `Line ${index + 1} says something about item ${index + 1}.`);
  const text = lines.join("\n");
  const chunks = chunkText(text, { maxTokens: 100, overlap: 16 });
  assert.ok(chunks.length > 5);
  assert.ok(chunks.every((chunk) => chunk.tokens <= 100));
  assert.equal(chunks[0].startLine, 1);
  assert.equal(chunks.at(-1).endLine, 400);
  assert.ok(chunks[1].startLine <= chunks[0].endLine, "the overlap repeats the end of the previous passage");
  const unique = chunks.reduce((total, chunk) => total + chunk.wholeTokens, 0);
  assert.ok(Math.abs(unique - estimateTokens(text)) <= chunks.length * 2, `${unique} against ${estimateTokens(text)}`);
  assert.equal(text.slice(chunks[2].start, chunks[2].end), chunks[2].text);
});

test("an empty text has no passage", () => {
  assert.deepEqual(chunkText(""), []);
  assert.deepEqual(chunkText("   \n "), []);
});
