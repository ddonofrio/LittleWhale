import assert from "node:assert/strict";
import { test } from "node:test";
import { problemsOfFeature } from "../../definition/options.mjs";
import { optionsIn, optionTable } from "./agents.mjs";
import { anchorHolds, limitsOf, measure, reserveOf, roomOf, windowOf } from "./budget.mjs";
import { IMAGE_TOKENS, messageTokens, OFFLOADED_IMAGE_TOKENS, textTokens, toolsTokens, usageTokens } from "./estimate.mjs";
import feature from "./feature.mjs";
import { createLogIndex } from "./log.mjs";

const user = (text) => ({ role: "user", content: [{ type: "text", text }] });

test("the token-budget feature is a sound declaration", () => {
  assert.deepEqual(problemsOfFeature(feature), []);
});

test("plain prices 400 ASCII characters as 100 tokens, and a message adds 4 for the block and 4 for the role", () => {
  assert.equal(textTokens("a".repeat(400), "plain"), 100);
  assert.equal(messageTokens(user("a".repeat(400)), "plain"), 108);
});

test("dense prices 400 CJK characters as 400 tokens and a 400-character base64 run as 200", () => {
  assert.equal(textTokens("中".repeat(400), "dense"), 400);
  assert.equal(textTokens("QUJD".repeat(100), "dense"), 200);
  assert.equal(textTokens("word ".repeat(80), "dense"), 100);
});

test("padded is the plain price times 1.3, rounded up", () => {
  assert.equal(messageTokens(user("a".repeat(400)), "padded"), Math.ceil(108 * 1.3));
});

test("an offloaded image counts as its placeholder line", () => {
  assert.equal(messageTokens({ role: "user", content: [{ type: "image", attachment: {}, offloaded: true }] }, "plain"), OFFLOADED_IMAGE_TOKENS + 4);
});

test("an image counts 1024 tokens, and a system message is priced as its text", () => {
  assert.equal(messageTokens({ role: "user", content: [{ type: "image", data: "xx", mimeType: "image/png" }] }, "plain"), IMAGE_TOKENS + 4);
  assert.equal(messageTokens({ role: "system", content: [{ type: "text", text: "a".repeat(40) }] }, "plain"), 14);
});

test("tool schemas are priced as their JSON, and usage as prompt, cache, and answer", () => {
  assert.equal(toolsTokens([], "plain"), 0);
  assert.equal(toolsTokens([{ name: "abcd" }], "plain"), Math.ceil(JSON.stringify([{ name: "abcd" }]).length / 4) + 4);
  assert.equal(usageTokens({ inputTokens: 10, outputTokens: 5, cacheReadTokens: 2 }), 17);
  assert.equal(usageTokens(undefined), null);
});

test("the reserve is the output limit capped by tokens and percent, and the budget is the rest", () => {
  assert.equal(reserveOf({ window: 8192, outputLimit: 8192, reserveMaxTokens: null, reserveMaxPercent: 25 }), 2048);
  assert.equal(reserveOf({ window: 200000, outputLimit: 32000, reserveMaxTokens: 20000, reserveMaxPercent: 100 }), 20000);
  assert.equal(reserveOf({ window: 8192, outputLimit: null, reserveMaxTokens: null, reserveMaxPercent: 100 }), 8192);
  assert.deepEqual(limitsOf({ declared: 8192, outputLimit: 8192, options: { assumedContextWindow: null, reserveMaxTokens: null, reserveMaxPercent: 25 } }), { window: 8192, source: "model", reserve: 2048, budget: 6144 });
});

test("an unknown window takes the assumed one, or none", () => {
  assert.deepEqual(windowOf({ declared: undefined, assumed: 8192 }), { window: 8192, source: "assumed" });
  assert.deepEqual(windowOf({ declared: null, assumed: null }), { window: null, source: "unknown" });
  assert.equal(limitsOf({ declared: null, options: { assumedContextWindow: null, reserveMaxTokens: null, reserveMaxPercent: 25 } }).budget, null);
});

test("a measurement is anchored on usage plus the nodes after the anchor, else a full estimate", () => {
  const nodes = [{ seq: 1, message: user("a".repeat(40)) }, { seq: 2, message: { role: "assistant", content: [{ type: "text", text: "b".repeat(40) }] } }, { seq: 3, message: user("c".repeat(40)) }];
  const full = measure({ nodes, toolsTokens: 10, estimator: "plain" });
  assert.equal(full.anchor, "estimate");
  assert.equal(full.measured, 10 + 18 * 3);
  const anchored = measure({ nodes, toolsTokens: 10, estimator: "plain", anchor: { index: 1, usage: { inputTokens: 500, outputTokens: 20 } }, entering: [user("d".repeat(40))] });
  assert.equal(anchored.anchor, "usage");
  assert.equal(anchored.measured, 520 + 18 + 18);
});

test("an anchor holds only when nothing was replaced after it and the route and tools are the same", () => {
  const header = { config: { provider: "p", model: "m" }, tools: [{ name: "read" }] };
  assert.equal(anchorHolds({ anchorSeq: 10, lastReplaceSeq: 5, anchorHeader: header, currentHeader: header }), true);
  assert.equal(anchorHolds({ anchorSeq: 10, lastReplaceSeq: 12, anchorHeader: header, currentHeader: header }), false);
  assert.equal(anchorHolds({ anchorSeq: 10, lastReplaceSeq: -1, anchorHeader: header, currentHeader: { ...header, tools: [] } }), false);
  assert.equal(anchorHolds({ anchorSeq: 10, lastReplaceSeq: -1, anchorHeader: header, currentHeader: { ...header, config: { provider: "p", model: "n" } } }), false);
});

test("the log index reads each surface node's event, the newest replacement, and the header before an event", () => {
  const log = createLogIndex();
  const session = {
    id: "s",
    surface: { nodes: [0, 2] },
    deriveEventMessage: (event) => event.data,
    deriveMessages: () => [],
  };
  log.observe(session, { seq: 0, type: "user/message", data: user("a") });
  log.observe(session, { seq: 1, type: "request/header", data: { header: { config: { provider: "p", model: "m" } } } });
  log.observe(session, { seq: 2, type: "user/message", data: user("b"), surfaceOp: { op: "replace", startSeq: 1, endSeq: 1 } });
  assert.deepEqual(log.nodes(session).map((node) => node.seq), [0, 2]);
  assert.equal(log.lastReplaceSeq(session), 2);
  assert.deepEqual(log.headerBefore(session, 2), { config: { provider: "p", model: "m" } });
  assert.equal(log.headerBefore(session, 1), null);
});

test("a session the index never saw is read positionally when every node has a message", () => {
  const log = createLogIndex();
  const session = { id: "r", surface: { nodes: [4, 5] }, deriveEventMessage: () => null, deriveMessages: () => [user("a"), user("b")] };
  assert.deepEqual(log.nodes(session).map((node) => node.message.content[0].text), ["a", "b"]);
  assert.equal(createLogIndex().nodes({ ...session, deriveMessages: () => [user("a")] }), null);
});

test("option tables give each agent its own options, and others the harness's", () => {
  const table = optionTable({ definition: { agents: [{ id: "a" }] }, options: { x: 1 }, optionsFor: () => ({ x: 2 }) });
  assert.deepEqual(optionsIn(table, "lw-a"), { x: 2 });
  assert.deepEqual(optionsIn(table, undefined), { x: 1 });
});

test("the room a prompt leaves for the reply is the window less the prompt, never below 0, and unknown without a window", () => {
  assert.equal(roomOf({ window: 16000, measured: 11000 }), 5000);
  assert.equal(roomOf({ window: 16000, measured: 17000 }), 0);
  assert.equal(roomOf({ window: null, measured: 100 }), null);
});
