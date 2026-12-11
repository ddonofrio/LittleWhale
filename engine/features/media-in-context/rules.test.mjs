import assert from "node:assert/strict";
import { test } from "node:test";
import { ADAPTER_CAPTION, IMAGE_RETURNED, IMAGE_TURN_TEXT, imageNames, imagesBeforeNewestTurn, imagesOverCap, nameTextOnlyImages, offloadTargets, placeToolImages, steppedKeep, toolImageCounts } from "./rules.mjs";

const image = (n, offloaded) => ({ type: "image", attachment: { attachmentId: `sha256:${String(n).padStart(8, "a")}`, name: `p${n}.png` }, ...(offloaded ? { offloaded: true } : {}) });
const userNode = (seq, ...blocks) => ({ seq, event: { type: "user/message" }, message: { role: "user", source: { kind: "user" }, content: [{ type: "text", text: "look" }, ...blocks] } });
const toolNode = (seq, id, ...blocks) => ({ seq, event: { type: "tool/result" }, message: { role: "tool", toolCallId: id, content: [{ type: "text", text: "r" }, ...blocks] } });
const url = (n) => ({ type: "image_url", image_url: { url: `data:image/png;base64,${n}` } });

test("images are dropped four at a time past the cap", () => {
  assert.equal(steppedKeep(9, 4), 1);
  assert.equal(steppedKeep(8, 4), 4);
  assert.equal(steppedKeep(3, 4), 3);
  assert.equal(steppedKeep(5, 2), 2);
});

test("the oldest retained images past the cap are offloaded, counting the ones entering", () => {
  const items = [userNode(1, image(1), image(2, true), image(3)), toolNode(2, "c", image(4)), userNode(3, image(5))];
  assert.deepEqual(imagesOverCap(items, { limit: 4, entering: 2 }), [{ seq: 1, index: 0 }, { seq: 1, index: 2 }, { seq: 2, index: 0 }, { seq: 3, index: 0 }]);
  assert.deepEqual(imagesOverCap(items, { limit: 4 }), []);
  assert.deepEqual(offloadTargets([{ seq: 1, index: 0 }, { seq: 1, index: 2 }, { seq: 2, index: 0 }]), [{ seq: 1, imageIndexes: [0, 2] }, { seq: 2, imageIndexes: [0] }]);
});

test("a compaction strips the images before the newest user turn", () => {
  const items = [userNode(1, image(1)), toolNode(2, "c", image(2)), userNode(3, image(3))];
  assert.deepEqual(imagesBeforeNewestTurn(items), [{ seq: 1, index: 0 }, { seq: 2, index: 0 }]);
  assert.equal(imagesBeforeNewestTurn(items, { newestEntering: true }).length, 3);
});

const body = () => ({
  messages: [
    { role: "assistant", tool_calls: [{ id: "a" }, { id: "b" }] },
    { role: "tool", tool_call_id: "a", content: "(see attached image)" },
    { role: "tool", tool_call_id: "b", content: "two" },
    { role: "user", content: [{ type: "text", text: ADAPTER_CAPTION }, url(1), url(2), url(3)] },
    { role: "user", content: "next" },
  ],
});

test("userTurn captions the images, keeps four a result, and joins the next user message", () => {
  const out = placeToolImages(body(), { mode: "userTurn", counts: { a: 1, b: 2 } }).messages;
  assert.equal(out.length, 4);
  assert.equal(out[1].content, IMAGE_RETURNED);
  assert.deepEqual(out[3].content, [{ type: "text", text: IMAGE_TURN_TEXT }, url(1), url(2), url(3), { type: "text", text: "next" }]);
});

test("inToolResult puts each result's images in its own tool message", () => {
  const out = placeToolImages(body(), { mode: "inToolResult", counts: { a: 1, b: 2 } }).messages;
  assert.deepEqual(out.map((message) => message.role), ["assistant", "tool", "tool", "user"]);
  assert.deepEqual(out[1].content, [url(1)]);
  assert.deepEqual(out[2].content, [{ type: "text", text: "two" }, url(2), url(3)]);
});

test("userTurnIfUnsupported leaves the adapter's form", () => {
  const input = body();
  assert.equal(placeToolImages(input, { mode: "userTurnIfUnsupported", counts: { a: 1 } }), input);
});

test("more than four images of one result are cut, and the caption counts them", () => {
  const many = { messages: [{ role: "tool", tool_call_id: "a", content: "x" }, { role: "user", content: [{ type: "text", text: ADAPTER_CAPTION }, url(1), url(2), url(3), url(4), url(5), url(6)] }] };
  const out = placeToolImages(many, { mode: "userTurn", counts: { a: 6 } }).messages;
  assert.equal(out[1].content[0].text, `${IMAGE_TURN_TEXT} (4 of 6)`);
  assert.equal(out[1].content.length, 5);
});

test("a text-only placeholder names its image", () => {
  const names = imageNames([userNode(1, image(1))]);
  const out = nameTextOnlyImages({ messages: [{ role: "user", content: [{ type: "text", text: "[image omitted because this model accepts text only; attachment sha256:aaaaaaa1]" }] }] }, names);
  assert.equal(out.messages[0].content[0].text, "[image p1.png: this model cannot see images]");
  assert.deepEqual(toolImageCounts([toolNode(1, "c", image(1), image(2, true))]), { c: 1 });
});
