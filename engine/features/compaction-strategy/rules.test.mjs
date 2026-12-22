import assert from "node:assert/strict";
import { stepOpen } from "./transaction.mjs";
import { test } from "node:test";
import { CLIP_MARKER, clipMiddle, clipOrder, isLocalAddress, middleDrop, middleOutReplyCap, resolveStrategy } from "./rules.mjs";
import { applyMiddleOut } from "./transforms.mjs";
import { balancedCuts, evictionUnits, groupTurns, isTurnStart, protectedGroups, runsOf, turnStartOf } from "./surface.mjs";

const user = (text, source = { kind: "user" }) => ({ role: "user", content: [{ type: "text", text }], source });
const assistant = (text, calls = []) => ({ role: "assistant", content: [{ type: "text", text }, ...calls.map((id) => ({ type: "tool-call", id, name: "read", arguments: "{}" }))] });
const tool = (id) => ({ role: "tool", toolCallId: id, content: [{ type: "text", text: "result" }] });
const items = (messages, tokens = 10) => messages.map((message, index) => ({ seq: index + 1, message, tokens }));

test("by provider is a checkpoint on this machine or a private network, a summary elsewhere", () => {
  for (const url of ["http://localhost:8080/v1", "http://127.0.0.1:1234", "http://192.168.1.20/v1", "http://10.0.0.5", "http://[::1]:8000", "http://box.local"]) assert.equal(resolveStrategy("by-provider", url), "checkpoint", url);
  for (const url of ["https://openrouter.ai/api/v1", "http://8.8.8.8", null]) assert.equal(resolveStrategy("by-provider", url), "summary", String(url));
  assert.equal(resolveStrategy("rolling", "http://localhost"), "rolling");
  assert.equal(isLocalAddress("not a url"), false);
});

test("middle-out keeps the first group and the last three, dropping middle groups oldest first", () => {
  const list = items([{ role: "system", content: [] }, user("first"), assistant("a1"), user("second"), assistant("a2"), user("third"), assistant("a3"), user("fourth")]);
  const { drop, after } = middleDrop({ items: list, current: 80, target: 60 });
  assert.deepEqual(drop, [2, 3]);
  assert.equal(after, 60);
  assert.deepEqual(middleDrop({ items: list.slice(0, 4), current: 40, target: 0 }).drop, []);
});

test("a long text is clipped at both ends around the marker; a short one is left", () => {
  const text = "a".repeat(5000);
  assert.equal(clipMiddle(text, 1500), "a".repeat(1500) + CLIP_MARKER + "a".repeat(1500));
  assert.equal(clipMiddle("short", 400), null);
});

test("clips go to tool results first, then user messages, then the last message", () => {
  const list = items([user("u1"), assistant("", ["c1"]), tool("c1"), user("u2")]);
  assert.deepEqual(clipOrder(list), [2, 0, 3]);
});

test("a protected item is never clipped", () => {
  const list = items([user("u1"), assistant("", ["c1"]), tool("c1"), user("u2")]);
  list[0].protected = true;
  assert.deepEqual(clipOrder(list), [2, 3]);
});

test("the reply cap after clipping is a quarter of the window, at least 1024", () => {
  assert.equal(middleOutReplyCap(8000), 2000);
  assert.equal(middleOutReplyCap(2000), 1024);
});

test("the request-time half merges touching user messages, clips reasoning, and caps the reply", () => {
  const reasoning = "r".repeat(2000);
  const body = { max_completion_tokens: 4000, messages: [{ role: "user", content: "a" }, { role: "user", content: "b" }, { role: "assistant", content: "x", reasoning_content: reasoning }] };
  const out = applyMiddleOut(body, { cap: 2000 });
  assert.equal(out.messages.length, 2);
  assert.equal(out.messages[0].content, "a\n\nb");
  assert.equal(out.messages[1].reasoning_content, "r".repeat(400) + CLIP_MARKER + "r".repeat(400));
  assert.equal(out.max_completion_tokens, 2000);
  assert.equal(applyMiddleOut({ max_tokens: 100, messages: [] }, { cap: 2000 }).max_tokens, 100);
});

test("a turn starts with a message the user wrote, not the runtime's reminder or a notice", () => {
  assert.equal(isTurnStart(user("hi")), true);
  assert.equal(isTurnStart({ role: "user", content: [] }), true);
  assert.equal(isTurnStart(user("<system-reminder>", { kind: "runtime-context" })), false);
  assert.equal(isTurnStart(user("note", { kind: "littlewhale-x", form: "notice" })), false);
  assert.equal(isTurnStart(assistant("a")), false);
});

test("a turn of a subagent starts with a message of the agent that launched it too, and of no other agent", () => {
  const from = (senderSessionId) => user("Agent lead sent a message: do it", { kind: "agent-message", form: "relay", senderSessionId });
  const child = turnStartOf({ session: { header: { parentSession: "p" } } });
  assert.equal(child(from("p")), true);
  assert.equal(child(from("its-own-child")), false);
  assert.equal(child(user("hi")), true);
  assert.equal(child(user("note", { kind: "subagent-settled", form: "notice", senderSessionId: "p" })), false);
  const lead = turnStartOf({ session: { header: {} } });
  assert.equal(lead(from("c")), false);
  assert.equal(lead(user("hi", { kind: "littlewhale-user" })), true, "the engine's own way to hand on the user's words");
});

test("cuts are balanced only where no tool call waits for its result", () => {
  const list = items([user("u"), assistant("", ["c1"]), tool("c1"), assistant("done")]);
  assert.deepEqual(balancedCuts(list).slice(0, 4), [true, true, false, true]);
});

test("eviction units start at a user turn and take what follows it; the protected groups stay", () => {
  const list = items([user("u1"), assistant("a1"), user("u2"), assistant("a2")]);
  const groups = groupTurns(list);
  const held = protectedGroups(list, groups);
  const units = evictionUnits(list, groups, held);
  assert.ok(units.length >= 1);
  assert.deepEqual(units[0].map((group) => groups[group]).flat(), [0, 1]);
  assert.ok([...held].some((group) => groups[group].includes(2)), "the newest user turn is held");
});

test("positions become contiguous runs", () => {
  assert.deepEqual(runsOf([1, 2, 3, 7, 8, 10]), [[1, 2, 3], [7, 8], [10]]);
});

test("a step is open only between its step/start and step/end, for that turn and step", () => {
  const start = (turn, step) => ({ type: "step/start", data: { turn, step } });
  const end = (turn, step) => ({ type: "step/end", data: { turn, step } });
  assert.equal(stepOpen([start(1, 1)], 1, 1), true);
  assert.equal(stepOpen([start(1, 1), end(1, 1)], 1, 1), false);
  assert.equal(stepOpen([start(1, 1), end(1, 1), { type: "turn/start", data: { turn: 2 } }], 2, 1), false);
  assert.equal(stepOpen([start(2, 2)], 2, 1), false);
});
