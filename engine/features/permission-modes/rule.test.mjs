import assert from "node:assert/strict";
import { test } from "node:test";
import { baseTable, foldMode, NEVER_GATED } from "./rule.mjs";

const TOOLS = { read: { readOnly: true }, write: {}, bash: { commands: ["command"] }, todo_write: {} };
const rule = (permission, action) => ({ permission, pattern: "*", action, source: "mode" });

test("read-only allows everything but refuses each tool that may change something", () => {
  assert.deepEqual(baseTable("read-only", TOOLS), [rule("*", "allow"), rule("edit", "deny"), rule("bash", "deny"), rule("todo_write", "deny")]);
});

test("ask asks about everything but the tools that never need approval", () => {
  assert.deepEqual(baseTable("ask", TOOLS), [rule("*", "ask"), rule("todo_write", "allow")]);
  assert.ok(NEVER_GATED.includes("todo_write"));
});

test("auto classifies everything but what only reads and what never needs approval", () => {
  assert.deepEqual(baseTable("auto", TOOLS), [rule("*", "classify"), rule("read", "allow"), rule("todo_write", "allow")]);
});

test("off allows everything but shells, which are classified when they run without OS isolation; full allows everything; rules has no base", () => {
  assert.deepEqual(baseTable("off", TOOLS), [rule("*", "allow"), rule("bash", "classify-if-unisolated")]);
  assert.deepEqual(baseTable("full", TOOLS), [rule("*", "allow")]);
  assert.deepEqual(baseTable("rules", TOOLS), []);
});

test("a session's mode is the last one its log records", () => {
  const type = "plugin:littlewhale/permission-modes";
  let state = null;
  state = foldMode(state, { type, data: { kind: "mode", mode: "ask" } }, type);
  state = foldMode(state, { type: "other", data: { kind: "mode", mode: "full" } }, type);
  state = foldMode(state, { type, data: { kind: "mode", mode: "nope" } }, type);
  assert.equal(state, "ask");
  assert.equal(foldMode(state, { type, data: { kind: "mode", mode: "full" } }, type), "full");
});
