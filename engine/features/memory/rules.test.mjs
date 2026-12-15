import assert from "node:assert/strict";
import { test } from "node:test";
import { BLOCK_PREFIX, BLOCK_SUFFIX, digestRequestText, DIGEST_MESSAGES, DIGEST_PROMPT, factsBlock, FULL_TEXT, injectBudget, newestFirst, parseDigestAnswer, redactText, saveDecision, scopeSize, unchangedText } from "./rules.mjs";

const memory = {
  entries: { colour: "teal", city: "Lyon", old: "kept" },
  changes: [{ version: 1, key: "colour" }, { version: 2, key: "city" }],
};

test("facts come newest change first, keys without a kept change last by name", () => {
  assert.deepEqual(newestFirst(memory), ["city", "colour", "old"]);
});

test("the block holds one scope.key: \"value\" line per fact inside Unsloth Studio's frame", () => {
  assert.deepEqual(factsBlock(memory, "team", 1024), { text: `${BLOCK_PREFIX}team.city: "Lyon"\nteam.colour: "teal"\nteam.old: "kept"\n${BLOCK_SUFFIX}`, omitted: 0 });
  assert.deepEqual(factsBlock({ entries: {}, changes: [] }, "team", 1024), { text: "", omitted: 0 });
});

test("facts past the budget are left out and counted, the newest kept", () => {
  const frame = Buffer.byteLength(BLOCK_PREFIX + BLOCK_SUFFIX);
  const { text, omitted } = factsBlock(memory, "team", frame + Buffer.byteLength('team.city: "Lyon"\n'));
  assert.equal(text, `${BLOCK_PREFIX}team.city: "Lyon"\n${BLOCK_SUFFIX}`);
  assert.equal(omitted, 2);
});

test("the automatic budget is a sixteenth of the window up to 1024 bytes, 4096 tokens when the window is unknown", () => {
  assert.equal(injectBudget(0, 32000), 1024);
  assert.equal(injectBudget(0, 8000), 500);
  assert.equal(injectBudget(0, null), 256);
  assert.equal(injectBudget(300, 32000), 300);
});

test("a save of the value held is unchanged, one past the limit is full, others save", () => {
  assert.equal(scopeSize({ a: "bc" }), 6);
  assert.equal(saveDecision({ a: "x" }, "a", "x", 10), "unchanged");
  assert.equal(saveDecision({ a: "x" }, "b", "y".repeat(10), 10), "full");
  assert.equal(saveDecision({ a: "x" }, "b", "y", null), "save");
  assert.equal(FULL_TEXT, "Memory is full. Shorten or remove an existing memory.");
});

test("a save of the value held is answered as done, in one sentence naming the key and nothing of the scope", () => {
  assert.equal(unchangedText("a"), '"a" already holds this value; nothing changed.');
  assert.equal(unchangedText("T-2-test-file-created"), '"T-2-test-file-created" already holds this value; nothing changed.');
});

test("a digest request carries Kilo Code's prompt, the previous digest, and the last 24 messages, redacted", () => {
  const messages = Array.from({ length: 30 }, (_, i) => ({ role: i % 2 ? "assistant" : "user", content: [{ type: "text", text: `message ${i}` }] }));
  messages.push({ role: "user", content: [{ type: "text", text: "my key is sk-abcdefghijklmnopqrstuvwxyz" }] });
  const text = digestRequestText(messages, "before");
  assert.ok(text.startsWith(DIGEST_PROMPT));
  assert.match(text, /Previous digest:\nbefore\n/);
  assert.equal((text.match(/^(User|Assistant): /gm) ?? []).length, DIGEST_MESSAGES);
  assert.doesNotMatch(text, /message 6\b/);
  assert.match(text, /User: my key is \[redacted\]$/);
});

test("a digest answer is read from its JSON, redacted, and kept as topic: summary", () => {
  assert.equal(parseDigestAnswer('```json\n{"topic": "Contact page", "summary": "Added the form; token=abc123def next."}\n```'), "Contact page: Added the form; [redacted] next.");
  assert.equal(parseDigestAnswer("plain words only"), "plain words only");
  assert.equal(parseDigestAnswer('{"topic": "", "summary": ""}'), "");
});

test("redaction masks Kilo Code's secret shapes and credentials in an address", () => {
  assert.equal(redactText("ghp_abcdefghijklmnopqrstuvwx and https://me:pw@host.test/x and ssh://git@host/x"), "[redacted] and https://[redacted]@host.test/x and ssh://git@host/x");
  assert.equal(redactText("password: hunter2"), "[redacted]");
  assert.equal(redactText("the author wrote"), "the author wrote");
});
