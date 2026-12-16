import assert from "node:assert/strict";
import { test } from "node:test";
import { absentText, applyChange, EMPTY_KEY_TEXT, emptyMemory, KEPT_CHANGES, KEY_MAX, keyProblem, LISTED_KEYS, LONG_KEY_TEXT, memoryFileName, memoryFrom, memoryNotice, memoryText, missingKeyText, removedText, setText } from "./memory.mjs";

/** A memory after a list of changes `[key, value, by]`. */
function after(changes) {
  let memory = emptyMemory();
  for (const [key, value, by] of changes) memory = applyChange(memory, key, value, by).memory;
  return memory;
}

test("a key is set, replaced, and removed, each change raising the version and naming who made it", () => {
  const memory = after([["color", "teal", "lead"], ["color", "blue", "coder-1"], ["size", "big", "lead"], ["size", null, "lead"]]);
  assert.equal(memory.version, 4);
  assert.deepEqual(memory.entries, { color: "blue" });
  assert.deepEqual(memory.changes.at(-1), { version: 4, key: "size", deleted: true, by: "lead" });
  assert.deepEqual(memory.changes[1], { version: 2, key: "color", value: "blue", by: "coder-1" });
});

test("an empty key and a key past the limit are refused with a sentence", () => {
  assert.deepEqual(applyChange(emptyMemory(), " ", "x", "lead"), { ok: false, message: EMPTY_KEY_TEXT });
  assert.deepEqual(applyChange(emptyMemory(), "k".repeat(KEY_MAX + 1), "x", "lead"), { ok: false, message: LONG_KEY_TEXT });
  assert.equal(keyProblem("k".repeat(KEY_MAX)), null);
  assert.equal(LONG_KEY_TEXT, "The key is longer than 128 characters.");
});

test("removing a key the memory does not hold succeeds and changes nothing: no new version, no change recorded", () => {
  const memory = after([["color", "teal", "lead"]]);
  assert.deepEqual(applyChange(memory, "gone", null, "lead"), { ok: true, unchanged: true, memory });
  assert.equal(absentText("gone"), '"gone" is not in the memory; nothing changed.');
});

test("reading a key the memory does not hold says so and names the keys it holds", () => {
  assert.equal(missingKeyText("T-10-criteria", { "T-9-criteria": "x", "T-10-plan": "y" }), '"T-10-criteria" is not in the memory. The keys it holds:\nT-9-criteria\nT-10-plan');
});

test("reading a key of an empty memory says the memory is empty", () => {
  assert.equal(missingKeyText("gone", {}), '"gone" is not in the memory. The swarm\'s episodic memory is empty.');
});

test("reading a key the memory does not hold names its first keys only, and how many more there are", () => {
  const entries = Object.fromEntries(Array.from({ length: LISTED_KEYS + 3 }, (_, n) => [`k${n}`, "v"]));
  const lines = missingKeyText("gone", entries).split("\n");
  assert.equal(lines.length, 1 + LISTED_KEYS + 1);
  assert.equal(lines[1], "k0");
  assert.equal(lines[LISTED_KEYS], `k${LISTED_KEYS - 1}`);
  assert.equal(lines.at(-1), "and 3 more; memory_read without a key reads them all.");
  assert.equal(LISTED_KEYS, 20);
  assert.equal(missingKeyText("gone", Object.fromEntries(Array.from({ length: LISTED_KEYS }, (_, n) => [`k${n}`, "v"]))).split("\n").length, 1 + LISTED_KEYS);
});

test("a memory keeps its last changes only", () => {
  const memory = after(Array.from({ length: KEPT_CHANGES + 5 }, (_, n) => [`k${n}`, "v", "lead"]));
  assert.equal(memory.changes.length, KEPT_CHANGES);
  assert.equal(memory.changes[0].version, 6);
});

test("the memory reads as one key: value per line, or a sentence when empty", () => {
  assert.equal(memoryText({ a: "1", b: "two" }), "a: 1\nb: two");
  assert.equal(memoryText({}), "The swarm's episodic memory is empty.");
  assert.equal(setText("a"), 'Set "a".');
  assert.equal(removedText("a"), 'Removed "a".');
});

test("at the first step an agent hears the memory as it is, and nothing when it is empty", () => {
  assert.equal(memoryNotice(after([["color", "teal", "lead"]]), undefined, "coder-1"), "The swarm's episodic memory, as it is now:\ncolor: teal");
  assert.equal(memoryNotice(emptyMemory(), undefined, "coder-1"), null);
});

test("later an agent hears each change others made since, and never its own", () => {
  const memory = after([["a", "1", "lead"], ["b", "2", "coder-1"], ["a", null, "lead"]]);
  assert.equal(memoryNotice(memory, 1, "coder-1"), 'The swarm\'s episodic memory changed:\n- lead removed "a"');
  assert.equal(memoryNotice(memory, 0, "lead"), 'The swarm\'s episodic memory changed:\n- coder-1 set "b" to: 2');
  assert.equal(memoryNotice(memory, 3, "coder-1"), null);
});

test("a malformed file reads as an empty memory, field by field", () => {
  assert.deepEqual(memoryFrom(null), emptyMemory());
  assert.deepEqual(memoryFrom({ version: -1, entries: { a: "1", b: 2 }, changes: [{ version: 1, key: "a" }, "x"] }), { version: 0, entries: { a: "1" }, changes: [{ version: 1, key: "a" }] });
});

test("a swarm's memory file is named by its id, which must be a safe file name", () => {
  assert.equal(memoryFileName("main"), "main.json");
  assert.throws(() => memoryFileName("../x"), /not a safe file name/);
});
