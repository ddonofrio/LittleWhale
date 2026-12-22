import assert from "node:assert/strict";
import { test } from "node:test";
import { isSubstantive, KEPT_HEADING, keptText, pinCeiling, pinnedSeqs } from "./rules.mjs";
import { turnStartOf } from "../compaction-strategy/surface.mjs";

const user = (seq, text, content) => ({ seq, message: { role: "user", source: { kind: "user" }, content: content ?? [{ type: "text", text }] } });
const reply = (seq, text) => ({ seq, message: { role: "assistant", content: [{ type: "text", text }] } });
const long = (word) => `${word} ${"i".repeat(100)}`;
const price = (messages) => messages.reduce((total, message) => total + Math.ceil(JSON.stringify(message.content).length / 4), 0);

test("a typed paragraph is an instruction; a short message or a continuation is not, however punctuated", () => {
  assert.equal(isSubstantive(user(1, long("Always")).message), true);
  assert.equal(isSubstantive(user(1, "Use tabs.").message), false);
  assert.equal(isSubstantive({ role: "user", content: [{ type: "text", text: `Please continue${".".repeat(90)}` }] }), false);
  assert.equal(isSubstantive({ role: "user", content: [{ type: "text", text: `${"…".repeat(40)} ok ${"!".repeat(50)}` }] }), false);
  assert.equal(isSubstantive(user(1, "", [{ type: "text", text: "look" }, { type: "image", attachment: {} }]).message), true);
});

test("the newest substantive turns before the newest one are pinned, at most count", () => {
  const items = [user(1, long("one")), reply(2, "ok"), user(3, long("two")), reply(4, "ok"), user(5, "short"), reply(6, "ok"), user(7, long("three")), reply(8, "ok"), user(9, long("newest"))];
  assert.deepEqual([...pinnedSeqs(items, { count: 2, ceiling: 1024, price })], [7, 3]);
  assert.deepEqual([...pinnedSeqs(items, { count: 0, ceiling: 1024, price })], []);
  // With a new turn's message about to enter, the newest turn on the surface is an earlier one.
  assert.deepEqual([...pinnedSeqs(items, { count: 2, ceiling: 1024, price, newestEntering: true })], [9, 7]);
});

test("an instruction that would pass the ceiling is skipped whole and the next one is taken", () => {
  const items = [user(1, long("small")), user(2, `big ${"b".repeat(12000)}`), user(3, long("newest"))];
  assert.deepEqual([...pinnedSeqs(items, { count: 1, ceiling: 1024, price })], [1]);
});

test("the ceiling is 1024 tokens or a tenth of the budget, whichever is smaller", () => {
  assert.equal(pinCeiling(4000), 400);
  assert.equal(pinCeiling(100000), 1024);
  assert.equal(pinCeiling(null), 1024);
});

test("a summary keeps the pinned instructions of its span under the heading", () => {
  const span = [{ ...user(1, long("keep")), protected: true }, reply(2, "ok"), user(3, long("drop"))];
  assert.equal(keptText(span), `\n\n${KEPT_HEADING}\n${long("keep")}`);
  assert.equal(keptText([user(3, long("drop"))]), "");
});

test("a summary that merges an earlier one keeps what that one kept", () => {
  const earlier = { seq: 1, message: { role: "user", source: { kind: "compact-checkpoint" }, content: [{ type: "text", text: `Summary.\n\n${KEPT_HEADING}\n${long("old")}` }] } };
  assert.equal(keptText([earlier, { ...user(2, long("new")), protected: true }]), `\n\n${KEPT_HEADING}\n${long("old")}\n\n${long("new")}`);
});

test("a subagent's earlier prompts are pinned as a user's are, with the rule for its turns", () => {
  const from = (seq, text) => ({ seq, message: { role: "user", source: { kind: "agent-message", senderSessionId: "p" }, content: [{ type: "text", text }] } });
  const startsTurn = turnStartOf({ session: { header: { parentSession: "p" } } });
  const items = [from(1, long("brief")), reply(2, "ok"), from(3, long("more")), reply(4, "ok")];
  assert.deepEqual([...pinnedSeqs(items, { count: 2, ceiling: 1000, price, startsTurn })], [1]);
  assert.deepEqual([...pinnedSeqs(items, { count: 2, ceiling: 1000, price })], [], "to another agent they are no instruction");
  assert.equal(keptText([{ ...items[0], protected: true }], startsTurn), `\n\n${KEPT_HEADING}\n${long("brief")}`);
});
