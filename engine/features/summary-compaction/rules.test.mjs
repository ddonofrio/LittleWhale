import assert from "node:assert/strict";
import { test } from "node:test";
import { chunkMessages, failureKind, foldChunks, frameSummary, kiloChunkSize, kiloNeedsChunks, kiloSerialize, stripThink, summaryCap, summaryFirstChunkTimeout, summaryTimeout, summaryWatchdog, turnSpan, unslothTranscript } from "./rules.mjs";
import { isTurnStart } from "../compaction-strategy/surface.mjs";
import { applyAck } from "./transforms.mjs";
import { summaryRoute } from "./feature.mjs";
import { UNSLOTH_ACK, UNSLOTH_HEADER } from "./texts.mjs";

const user = (text) => ({ role: "user", content: [{ type: "text", text }] });
const call = (id) => ({ role: "assistant", content: [{ type: "tool-call", id, name: "read", arguments: '{"file_path":"a"}' }] });
const result = (id, text) => ({ role: "tool", toolCallId: id, content: [{ type: "text", text }] });

test("Kilo Code's transcript names each part and cuts a tool result at 2000 characters", () => {
  const lines = kiloSerialize([user("hi"), call("c1"), result("c1", "z".repeat(5000))]);
  assert.equal(lines[0], "[User]: hi");
  assert.ok(lines[1].startsWith('[Assistant tool call]: read({"file_path":"a"})\n[Tool result]: '));
  assert.ok(lines[1].endsWith("z".repeat(2000) + "\n[truncated]"));
  assert.deepEqual(kiloSerialize([call("c1"), result("c1", "z")], { stripTools: true }), ['[Assistant tool call]: read({"file_path":"a"})']);
});

test("Unsloth Studio's transcript cuts a tool result over 3000 characters to its two halves", () => {
  const text = "a".repeat(2000) + "b".repeat(2000);
  const transcript = unslothTranscript([user("hi"), result("c1", text)]);
  assert.ok(transcript.startsWith("<user>\nhi\n</user>"));
  assert.ok(transcript.includes(`<tool>\n${"a".repeat(1500)}\n[...]\n${"b".repeat(1500)}\n</tool>`));
  assert.ok(!unslothTranscript([result("c1", "x")], { stripTools: true }).includes("<tool>"));
});

test("the cap is the set number, the model's limit when unlimited, and scaled to a quarter of the budget, 1024 to the set number", () => {
  assert.equal(summaryCap({ summaryMaxTokens: 300, summaryScaleToBudget: false }, { budget: 1600 }), 300);
  assert.equal(summaryCap({ summaryMaxTokens: null, summaryScaleToBudget: false }, { budget: 1600 }, 400), 400);
  assert.equal(summaryCap({ summaryMaxTokens: 300, summaryScaleToBudget: true }, { budget: 1600 }), 1024);
  assert.equal(summaryCap({ summaryMaxTokens: 8000, summaryScaleToBudget: true }, { budget: 20000 }), 5000);
});

test("chunks never split a tool call from its result", () => {
  const priced = [user("a"), call("c1"), result("c1", "r"), user("b")].map((message) => ({ message, tokens: 10 }));
  const chunks = chunkMessages(priced, 15);
  assert.deepEqual(chunks.map((chunk) => chunk.map((message) => message.role)), [["user"], ["assistant", "tool"], ["user"]]);
  assert.throws(() => foldChunks(Array.from({ length: 9 }, () => ({ message: user("x"), tokens: 10 })), 10), /more than 8 summary calls/);
});

test("Kilo Code chunks when the padded span and its reply do not fit, in chunks of 60% of the usable window", () => {
  // ceil(1000 · 1.3) + 2048 = 3348.
  assert.equal(kiloNeedsChunks(1000, 3000), true);
  assert.equal(kiloNeedsChunks(1000, 3348), false);
  assert.equal(kiloNeedsChunks(1000, null), false);
  assert.equal(kiloChunkSize(10000), 6000);
  assert.equal(kiloChunkSize(100), 1000);
});

test("each style frames the summary its way, and a think block is stripped", () => {
  assert.equal(frameSummary("unsloth", " text ")[0].text, `${UNSLOTH_HEADER}text`);
  assert.equal(frameSummary("kilo", "text")[0].text, "text");
  assert.equal(frameSummary("deepseek", "text").length, 3);
  assert.equal(stripThink("<think>hm</think>\nSummary"), "Summary");
});

test("failures are read as a cut, an empty summary, a payload error, or another error", () => {
  assert.equal(failureKind({ code: "MAX_TOKENS" }), "cut");
  assert.equal(failureKind({ code: "EMPTY_SUMMARY" }), "empty");
  assert.equal(failureKind({ message: "413 Request Entity Too Large" }), "payload");
  assert.equal(failureKind(new Error("boom")), "error");
  assert.equal(summaryTimeout(1000), 600000);
  assert.equal(summaryTimeout(2_000_000), 1_000_000_000);
});

test("the acknowledgement follows a summary message once", () => {
  const body = { messages: [{ role: "system", content: "s" }, { role: "user", content: `${UNSLOTH_HEADER}x` }, { role: "user", content: "next" }] };
  const out = applyAck(body, { header: UNSLOTH_HEADER, text: UNSLOTH_ACK });
  assert.deepEqual(out.messages.map((message) => message.role), ["system", "user", "assistant", "user"]);
  assert.equal(applyAck(out, { header: UNSLOTH_HEADER, text: UNSLOTH_ACK }), out);
});

test("a summary model names a provider of the harness and, for a provider with no catalog, a model an agent has", () => {
  const definition = { providers: [{ id: "scripted" }, { id: "openrouter" }], agents: [{ models: [{ providerId: "scripted", modelId: "lead" }] }] };
  const routes = { scripted: "lw-scripted", openrouter: "openrouter" };
  assert.equal(summaryRoute("", definition, routes), null);
  assert.deepEqual(summaryRoute("scripted/lead", definition, routes), { provider: "lw-scripted", model: "lead" });
  assert.deepEqual(summaryRoute("openrouter/qwen/qwen3", definition, routes), { provider: "openrouter", model: "qwen/qwen3" });
  assert.throws(() => summaryRoute("scripted/other", definition, routes), /not a model of any agent/);
  assert.throws(() => summaryRoute("nowhere/x", definition, routes), /names no provider/);
});

test("a summary call times out without a first chunk, after 120 s without a chunk, or past its total time from the first chunk", () => {
  let now = 0;
  const timers = [];
  const clock = { now: () => now, setTimeout: (fn, ms) => timers.push({ at: now + ms, fn }) - 1, clearTimeout: (id) => (timers[id] = null) };
  const run = (until) => {
    for (const [id, timer] of timers.entries()) if (timer && timer.at <= until) { timers[id] = null; now = timer.at; timer.fn(); }
    now = until;
  };
  const expired = [];
  const watch = summaryWatchdog({ firstMs: summaryFirstChunkTimeout(100), totalMs: 600_000 }, (kind) => expired.push(kind), clock);
  run(299_000);
  assert.deepEqual(expired, []);
  watch.chunk();
  run(299_000 + 119_000);
  watch.chunk();
  run(299_000 + 119_000 + 121_000);
  assert.deepEqual(expired, ["idle"]);
  assert.equal(summaryFirstChunkTimeout(100), 300_000);
  assert.equal(summaryFirstChunkTimeout(50 * 400), 400_000);
  const first = [];
  summaryWatchdog({ firstMs: 300_000, totalMs: 600_000 }, (kind) => first.push(kind), clock);
  run(now + 300_000);
  assert.deepEqual(first, ["first"]);
  const total = [];
  const steady = summaryWatchdog({ firstMs: 300_000, idleMs: 120_000, totalMs: 200_000 }, (kind) => total.push(kind), clock);
  steady.chunk();
  for (let step = 0; step < 4; step += 1) { run(now + 60_000); steady.chunk(); }
  assert.deepEqual(total, ["total"]);
  assert.equal(failureKind(Object.assign(new Error("x"), { code: "SUMMARY_TIMEOUT" })), "timeout");
});

test("a turn in progress is spanned to its last balanced cut, with the message that opened it, once work followed it", () => {
  const items = (messages) => messages.map((message, seq) => ({ seq, message }));
  const span = (list) => turnSpan(list, { from: 1, startsTurn: isTurnStart });
  const system = { role: "system", content: [] };
  assert.deepEqual(span(items([system, user("do it"), call("c1"), result("c1", "z"), call("c2")])), { opening: 1, end: 4 });
  assert.equal(span(items([system, user("do it")])), null);
  assert.equal(span(items([system, call("c1"), result("c1", "z")])), null, "nothing opened it");
  assert.deepEqual(span([...items([system, user("do it"), call("c1"), result("c1", "z")]), { seq: null, message: user("and that") }]), { opening: 1, end: 4 });
});
