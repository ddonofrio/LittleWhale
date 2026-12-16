import assert from "node:assert/strict";
import { test } from "node:test";
import { COMMON_PATTERNS, compilePatterns, createStreamMasker, holdBackFrom, invalidPatternNote, literalHead, MASK, redact, redactMessages, UNSLOTH_PATTERNS } from "./rule.mjs";

const common = compilePatterns(COMMON_PATTERNS);
const studio = compilePatterns(UNSLOTH_PATTERNS);
const GITHUB = `ghp_${"a1B2".repeat(9)}`;

test("common key shapes are masked, and ordinary text is not", () => {
  const text = `token=${GITHUB} aws=AKIAABCDEFGHIJKLMNOP openai=sk-proj-${"x".repeat(30)} words sk-short`;
  const out = redact(text, common);
  assert.equal(out.text, `token=${MASK} aws=${MASK} openai=${MASK} words sk-short`);
  assert.equal(out.count, 3);
});

test("Unsloth Studio's patterns mask its keys and desktop tokens, as Studio's tests expect", () => {
  assert.equal(redact("key sk-unsloth-0123abcd done", studio).text, `key ${MASK} done`);
  assert.equal(redact("sk-unsloth-internal-x desktop-app", studio).text, "sk-unsloth-internal-x desktop-app");
  assert.equal(redact(`desktop-${"A".repeat(40)}`, studio).text, MASK);
});

test("literal keys are masked wherever they appear, and keys too short to be keys are not", () => {
  const out = redact("a sk-real-key-1 b sk-real-key-1", { literals: ["sk-real-key-1", "abc"] });
  assert.deepEqual(out, { text: `a ${MASK} b ${MASK}`, count: 2 });
  assert.equal(redact("abc", { literals: ["abc"] }).text, "abc");
});

test("a pattern that is not a regular expression is reported and skipped", () => {
  assert.deepEqual(compilePatterns(["(", "x+"]).invalid, ["("]);
  assert.equal(compilePatterns(["(", "x+"]).regexes.length, 1);
  assert.match(invalidPatternNote("("), /^The secret-redaction pattern "\(" is not a regular expression/);
});

test("a pattern's literal head is its text before the first special character", () => {
  assert.equal(literalHead("sk-unsloth-[0-9a-fA-F]{8,}"), "sk-unsloth-");
  assert.equal(literalHead("gh[pousr]_"), "gh");
  assert.equal(literalHead("[a-z]+"), "");
});

test("a credential open at the end of a chunk is held back, and a terminated one is not", () => {
  assert.equal(holdBackFrom("value: sk-unsloth-01", ["sk-unsloth-"]), 7);
  assert.equal(holdBackFrom("value: sk-unsloth-01 done", ["sk-unsloth-"]), 25);
  assert.equal(holdBackFrom("value: sk-unslo", ["sk-unsloth-"]), 7);
});

test("a key cut between two chunks of a stream is masked whole, and nothing of it is shown early", () => {
  const masker = createStreamMasker(studio);
  const first = masker.push("key: sk-unsloth-0123");
  assert.equal(first, "key: ");
  const second = masker.push("abcd and more\n");
  const rest = masker.end();
  assert.equal(first + second + rest, `key: ${MASK} and more\n`);
});

test("a stream masker masks literal keys cut between chunks", () => {
  const masker = createStreamMasker({ literals: ["sk-real-key-123"] });
  const out = masker.push("x sk-real-") + masker.push("key-123 y") + masker.end();
  assert.equal(out, `x ${MASK} y`);
});

test("literals are masked in every message's text of a chat request, strings and text parts alike", () => {
  const body = { messages: [{ role: "tool", content: "found sk-real-key-1" }, { role: "user", content: [{ type: "text", text: "sk-real-key-1" }, { type: "image_url" }] }, { role: "assistant", content: null }] };
  assert.equal(redactMessages(body, ["sk-real-key-1"]), 2);
  assert.equal(body.messages[0].content, `found ${MASK}`);
  assert.equal(body.messages[1].content[0].text, MASK);
});

test("literals are masked in the input of a Responses request: messages' text and tool results' output", () => {
  const body = {
    input: [
      { role: "developer", content: "system sk-real-key-1" },
      { role: "user", content: [{ type: "input_text", text: "sk-real-key-1" }, { type: "input_image", image_url: "data:" }] },
      { type: "function_call", call_id: "c", name: "read", arguments: "{}" },
      { type: "function_call_output", call_id: "c", output: "found sk-real-key-1" },
      { type: "function_call_output", call_id: "d", output: [{ type: "input_text", text: "sk-real-key-1 again" }] },
      { type: "message", role: "assistant", content: [{ type: "output_text", text: "it is sk-real-key-1" }] },
    ],
  };
  assert.equal(redactMessages(body, ["sk-real-key-1"]), 5);
  assert.equal(body.input[0].content, `system ${MASK}`);
  assert.equal(body.input[1].content[0].text, MASK);
  assert.equal(body.input[3].output, `found ${MASK}`);
  assert.equal(body.input[4].output[0].text, `${MASK} again`);
  assert.equal(body.input[5].content[0].text, `it is ${MASK}`);
});
