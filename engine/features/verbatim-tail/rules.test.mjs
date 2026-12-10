import assert from "node:assert/strict";
import { test } from "node:test";
import { retainTarget, tailStart } from "./rules.mjs";

const user = (text) => ({ role: "user", content: [{ type: "text", text }], source: { kind: "user" } });
const assistant = (text, calls = []) => ({ role: "assistant", content: [{ type: "text", text }, ...calls.map((id) => ({ type: "tool-call", id, name: "read", arguments: "{}" }))] });
const tool = (id) => ({ role: "tool", toolCallId: id, content: [{ type: "text", text: "r" }] });
const items = (messages, tokens = 100) => messages.map((message, index) => ({ seq: index + 1, message, tokens }));
const base = { retainPercent: 25, retainMinTokens: 0, retainMaxTokens: null };

test("the target is a share of the budget, clamped, and kept below the threshold", () => {
  assert.equal(retainTarget({ budget: 1600 }, base), 400);
  assert.equal(retainTarget({ budget: 1600 }, { ...base, retainMinTokens: 1000 }), 1000);
  assert.equal(retainTarget({ budget: 1600 }, { ...base, retainMaxTokens: 100 }), 100);
  assert.equal(retainTarget({ budget: 1600 }, { ...base, retainPercent: 90 }, 80), 1264);
});

test("turnStart keeps whole user turns, newest first, within the target", () => {
  const list = items([user("u1"), assistant("a1"), user("u2"), assistant("a2"), user("u3"), assistant("a3")]);
  assert.equal(tailStart({ items: list, from: 0, target: 400, tailTurns: null, cut: "turnStart" }), 2);
  assert.equal(tailStart({ items: list, from: 0, target: 100, tailTurns: null, cut: "turnStart" }), 4);
  assert.equal(tailStart({ items: list, from: 0, target: 10000, tailTurns: 1, cut: "turnStart" }), 4);
});

test("splitTurn keeps what fits of the older turn, at a balanced cut; anyMessage walks message by message", () => {
  const list = items([user("u1"), assistant("", ["c1"]), tool("c1"), assistant("done"), user("u2"), assistant("a2")]);
  assert.equal(tailStart({ items: list, from: 0, target: 300, tailTurns: null, cut: "splitTurn" }), 3);
  assert.equal(tailStart({ items: list, from: 0, target: 300, tailTurns: null, cut: "anyMessage" }), 3);
  assert.equal(tailStart({ items: list, from: 0, target: 300, tailTurns: null, cut: "turnStart" }), 4);
});

test("with tailZero the tail is only the current turn", () => {
  const list = [...items([user("u1"), assistant("a1"), user("u2")]), { seq: null, message: user("u3"), tokens: 100 }];
  assert.equal(tailStart({ items: list, from: 0, target: 10000, tailTurns: null, cut: "turnStart", tailZero: true }), 3);
});
