import assert from "node:assert/strict";
import { test } from "node:test";
import { createGate, notFoundText, notObservedText } from "./rule.mjs";

const target = { targetKey: "/env/a.txt", displayPath: "a.txt" };

test("an unread file may be created but not replaced: the write guard is create-if-absent", () => {
  const gate = createGate();
  assert.deepEqual(gate.writeIntent({}, target), { kind: "createIfAbsent" });
});

test("a file read at a version may be replaced at that version", () => {
  const gate = createGate();
  const session = {};
  gate.observe(session, target, { kind: "present", version: "v1" });
  assert.deepEqual(gate.writeIntent(session, target), { kind: "replaceIfVersion", version: "v1" });
  assert.deepEqual(gate.requirePresent(session, target, "edit"), { version: "v1" });
});

test("an edit or delete of an unread file is refused with DeepSeek Harness's text", () => {
  const gate = createGate();
  assert.deepEqual(gate.requirePresent({}, target, "edit"), { error: { code: "FS_NOT_OBSERVED", message: 'edit requires reading "a.txt" first' } });
  assert.equal(notObservedText("delete", "b"), 'delete requires reading "b" first');
});

test("a file seen missing may be created, and its edit is refused as not found", () => {
  const gate = createGate();
  const session = {};
  gate.observe(session, target, { kind: "absent" });
  assert.deepEqual(gate.writeIntent(session, target), { kind: "createIfAbsent" });
  assert.deepEqual(gate.requirePresent(session, target, "edit").error, { code: "FS_NOT_FOUND", message: notFoundText("edit", "a.txt") });
  assert.equal(notFoundText("edit", "a.txt"), 'cannot edit "a.txt": not found');
});

test("observations belong to one session: another session, or a call without one, has seen nothing", () => {
  const gate = createGate();
  gate.observe({}, target, { kind: "present", version: "v1" });
  assert.equal(gate.requirePresent({}, target, "edit").error.code, "FS_NOT_OBSERVED");
  assert.equal(gate.requirePresent(undefined, target, "edit").error.code, "FS_NOT_OBSERVED");
  gate.observe(undefined, target, { kind: "present", version: "v1" });
});

test("clear forgets every observation", () => {
  const gate = createGate();
  const session = {};
  gate.observe(session, target, { kind: "present", version: "v1" });
  gate.clear();
  assert.equal(gate.requirePresent(session, target, "edit").error.code, "FS_NOT_OBSERVED");
});
