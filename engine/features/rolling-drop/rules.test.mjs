import assert from "node:assert/strict";
import { test } from "node:test";
import { dropNoticeText, OMITTED_TOOL_EXCHANGE, planDrop, trimTarget } from "./rules.mjs";
import { applyPlaceholders } from "./transforms.mjs";
import { touchingAfterDrops } from "./plugin.mjs";
import { DROP_SOURCE } from "../compaction-strategy/surface.mjs";

const user = (text) => ({ role: "user", content: [{ type: "text", text }], source: { kind: "user" } });
const assistant = (text) => ({ role: "assistant", content: [{ type: "text", text }] });
const items = (messages, tokens = 100) => messages.map((message, index) => ({ seq: index + 1, message, tokens }));

test("the trim target is the threshold less the headroom and the recall reserve", () => {
  assert.equal(trimTarget({ threshold: 1600, headroomPercent: 25 }), 1200);
  assert.equal(trimTarget({ threshold: 1600, headroomPercent: 0 }), 1600);
  assert.equal(trimTarget({ threshold: 1600, headroomPercent: 25, recallReserve: 2048 }), 1);
});

test("a drop takes whole turns, oldest first, until the prompt is under the target, and keeps the newest", () => {
  const list = items([user("u1"), assistant("a1"), user("u2"), assistant("a2"), user("u3")]);
  const plan = planDrop({ items: list, current: 500, target: 300, minBite: false });
  assert.deepEqual(plan.drop, [0, 1]);
  assert.equal(plan.after, 300);
  assert.equal(plan.turns, 1);
  assert.deepEqual(planDrop({ items: list.slice(4), current: 100, target: 0, minBite: false }).drop, []);
});

test("the notice counts the turns and names the search tool only when it can find them", () => {
  assert.equal(dropNoticeText(1, false), "[1 earlier turn was dropped to free context.]");
  assert.equal(dropNoticeText(3, true), '[3 earlier turns were dropped to free context. Search them with knowledge_search, scope "conversation".]');
});

test("two user messages a drop left touching are found, and the placeholder goes between them in the request", () => {
  const marker = { role: "user", content: [{ type: "text", text: "[2 earlier turns were dropped to free context.]" }], source: { kind: DROP_SOURCE, turns: 2 } };
  const nodes = [{ seq: 1, message: { role: "system", content: [] } }, { seq: 5, message: marker }, { seq: 6, message: user("u3") }, { seq: 7, message: assistant("a3") }];
  assert.deepEqual(touchingAfterDrops(nodes), [1]);
  const body = { messages: [{ role: "system", content: "s" }, { role: "user", content: "marker" }, { role: "user", content: "u3" }] };
  const out = applyPlaceholders(body, { before: [1], text: OMITTED_TOOL_EXCHANGE });
  assert.deepEqual(out.messages.map((message) => message.role), ["system", "user", "assistant", "user"]);
  assert.equal(out.messages[2].content, OMITTED_TOOL_EXCHANGE);
  assert.equal(applyPlaceholders(body, { before: [], text: "x" }), body);
});
