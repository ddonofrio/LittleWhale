import assert from "node:assert/strict";
import { test } from "node:test";
import { CLEARED, isCleared, planClearOld, planHeadTail, PRUNE_MARKER, pruneHeadTail, prunesAt, textLength, toolNames } from "./rules.mjs";

const text = (value) => [{ type: "text", text: value }];
let seq = 0;
const user = (value) => ({ seq: ++seq, event: { type: "user/message" }, message: { role: "user", source: { kind: "user" }, content: text(value) }, tokens: 10 });
const calls = (...ids) => ({ seq: ++seq, event: { type: "assistant/message" }, message: { role: "assistant", content: ids.map(([id, name]) => ({ type: "tool-call", id, name, arguments: "{}" })) }, tokens: 10 });
const result = (id, tokens, extra = {}) => ({ seq: ++seq, event: { type: "tool/result" }, message: { role: "tool", toolCallId: id, content: text("r".repeat(tokens * 4)), ...extra }, tokens });

test("head and tail keep their code points around the marker", () => {
  const out = pruneHeadTail(text("a".repeat(10000)), { threshold: 8192, head: 4096, tail: 1024 });
  assert.equal(out[0].text, "a".repeat(4096) + PRUNE_MARKER + "a".repeat(1024));
});

test("a result at or under the threshold is left alone", () => {
  assert.equal(pruneHeadTail(text("a".repeat(5000)), { threshold: 8192, head: 4096, tail: 1024 }), null);
});

test("a cut that would not make the result shorter is not made", () => {
  assert.equal(pruneHeadTail(text("a".repeat(100)), { threshold: 1, head: 80, tail: 30 }), null);
});

test("rich blocks keep their place, and the marker goes once where the text is cut", () => {
  const blocks = [{ type: "text", text: "x".repeat(50) }, { type: "image", attachment: {} }, { type: "text", text: "y".repeat(50) }];
  const out = pruneHeadTail(blocks, { threshold: 20, head: 10, tail: 10 });
  assert.deepEqual(out.map((block) => block.type), ["text", "image", "text"]);
  assert.equal(out[0].text, "x".repeat(10) + PRUNE_MARKER);
  assert.equal(out[2].text, "y".repeat(10));
});

test("surrogate pairs are counted and cut as one code point", () => {
  assert.equal(textLength(text("😀😀")), 2);
  assert.equal(pruneHeadTail(text("😀".repeat(100)), { threshold: 10, head: 2, tail: 1 })[0].text, "😀😀" + PRUNE_MARKER + "😀");
});

test("headTail rewrites every tool result over the threshold and nothing else", () => {
  const items = [user("go"), calls(["c1", "read"], ["c2", "read"]), result("c1", 2500), result("c2", 100)];
  const rewrites = planHeadTail(items, { threshold: 8192, head: 4096, tail: 1024 });
  assert.equal(rewrites.length, 1);
  assert.equal(rewrites[0].item, items[2]);
});

test("clearOld skips the last two user turns, keeps the newest protected tokens, and clears older results", () => {
  const items = [
    user("one"), calls(["a", "read"]), result("a", 30000),
    user("two"), calls(["b", "read"]), result("b", 30000),
    user("three"), calls(["c", "read"]), result("c", 30000),
    user("four"), calls(["d", "read"]), result("d", 30000),
  ];
  const plan = planClearOld(items, { protectTokens: 40000, minFreed: 20000 });
  // d and c are inside the last two user turns; b fits the protected 40000; a goes.
  assert.deepEqual(plan.rewrites.map((rewrite) => rewrite.item.message.toolCallId), ["a"]);
  assert.equal(plan.rewrites[0].content[0].text, CLEARED);
  assert.equal(plan.freed, 30000);
});

test("clearOld does nothing when no more than the minimum would be freed", () => {
  const items = [user("one"), calls(["a", "read"]), result("a", 10000), user("two"), user("three")];
  assert.equal(planClearOld(items, { protectTokens: 0, minFreed: 20000 }).rewrites.length, 0);
  assert.equal(planClearOld(items, { protectTokens: 0, minFreed: 0 }).rewrites.length, 1);
});

test("clearOld passes over protected tools and failed calls, and stops at a cleared result or a summary", () => {
  const skill = [user("one"), calls(["s", "skill"], ["e", "read"]), result("s", 500), result("e", 500, { isError: true }), user("two"), user("three")];
  assert.equal(planClearOld(skill, { protectTokens: 0, minFreed: 0 }).rewrites.length, 0);
  const cleared = [user("one"), calls(["a", "read"]), result("a", 500), calls(["b", "read"]), { ...result("b", 1), message: { role: "tool", toolCallId: "b", content: text(CLEARED) } }, calls(["c", "read"]), result("c", 500), user("two"), user("three")];
  assert.deepEqual(planClearOld(cleared, { protectTokens: 0, minFreed: 0 }).rewrites.map((rewrite) => rewrite.item.message.toolCallId), ["c"]);
  const summarized = [user("one"), calls(["a", "read"]), result("a", 500), { seq: ++seq, event: { type: "user/message" }, message: { role: "user", source: { kind: "compact-checkpoint" }, content: text("summary") }, tokens: 5 }, calls(["c", "read"]), result("c", 500), user("two"), user("three")];
  assert.deepEqual(planClearOld(summarized, { protectTokens: 0, minFreed: 0 }).rewrites.map((rewrite) => rewrite.item.message.toolCallId), ["c"]);
});

test("a call's tool name is read from the assistant message that made it", () => {
  assert.equal(toolNames([calls(["x", "grep"])]).get("x"), "grep");
  assert.equal(isCleared(text(CLEARED)), true);
});

test("each pruneWhen prunes at its moments, a payload at all of them, and off never", () => {
  const at = (pruneWhen, moment, mode = "headTail") => prunesAt({ pruneToolResults: mode, pruneWhen }, moment);
  assert.deepEqual(["beforeCompaction", "afterCompaction", "turnEnd", "payload"].map((moment) => at("underPressure", moment)), [true, false, false, true]);
  assert.deepEqual(["beforeCompaction", "afterCompaction", "turnEnd", "payload"].map((moment) => at("afterCompaction", moment)), [false, true, false, true]);
  assert.deepEqual(["beforeCompaction", "afterCompaction", "turnEnd", "payload"].map((moment) => at("everyTurn", moment)), [false, true, true, true]);
  assert.equal(at("underPressure", "payload", "off"), false);
});
