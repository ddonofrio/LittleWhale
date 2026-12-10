// The instruction-pins feature through the public API: pinned instructions survive a rolling drop and middle-out,
// a summary quotes them word for word, continuations and oversized instructions are not pinned, none are with 0,
// the most is accepted, and an agent's own count.
import assert from "node:assert/strict";
import { covers, harness, say, test } from "../../../testing/index.mjs";
import { agentRequests, CORE, contextOptions, isSummaryCall, long, messagesOf, smallAgent, userTexts, wireText } from "../../compaction-strategy/e2e/helpers.mjs";
import { KEPT_HEADING } from "../rules.mjs";

/** Instructions short enough for the pins' ceiling on a 2000-token window (160 tokens), long enough to count. */
const instruction = (letter) => `Instruction ${letter}: always answer in French and name the file you used for every single claim you make.`;
/** A filler turn of 500 tokens: substantive, but too large to pin. */
const filler = (word) => long(word, 2000);

const features = (strategy, more = []) => [...CORE, "instruction-pins", ...more, ...(strategy === "rolling" ? ["rolling-drop"] : [])];
const options = (strategy, pinnedInstructions, own = {}, mounted = features(strategy)) =>
  contextOptions({ "compaction-strategy": { compactionStrategy: strategy }, "instruction-pins": { pinnedInstructions }, ...own }, mounted);

/** A harness that sends each message as one turn, under a strategy and a number of pins. */
async function conversation(t, messages, { strategy = "rolling", pins = 2, more = [], own = {}, agentOptions, routes } = {}) {
  const mounted = features(strategy, more);
  const h = await harness(t, {
    features: mounted,
    agents: [smallAgent()],
    options: options(strategy, pins, own, mounted),
    ...(agentOptions ? { agentOptions } : {}),
    ...(routes ? { routes } : {}),
    script: messages.map((_, index) => say(`Done ${index}.`)),
  });
  for (const message of messages) await h.send(message);
  return h;
}

/** The user texts of the lead's last request of its own. */
const lastTexts = (h) => userTexts(agentRequests(h).at(-1));
const sent = (h, text) => lastTexts(h).some((item) => item.includes(text));
const SEQUENCE = [instruction("Z"), filler("f0"), instruction("A"), filler("f1"), instruction("B"), filler("f2"), filler("f3")];

test("with two pins, the two latest instructions survive drops of older and newer turns, and an older one goes", async (t) => {
  covers(t, "instruction-pins#survives-rolling-drop", "instruction-pins.pinnedInstructions:typical");
  const h = await conversation(t, SEQUENCE);
  assert.ok(sent(h, instruction("A")), "A is pinned");
  assert.ok(sent(h, instruction("B")), "B is pinned");
  assert.ok(!sent(h, instruction("Z")), "Z is older than the two pins");
  assert.ok(!sent(h, "f0 ") && !sent(h, "f1 "), "turns older and newer than A were dropped");
});

test("with no pins, a drop removes the instructions like any turn", async (t) => {
  covers(t, "instruction-pins#zero-off", "instruction-pins.pinnedInstructions:min", "preset:unsloth");
  const h = await conversation(t, SEQUENCE, { pins: 0 });
  assert.ok(!sent(h, instruction("A")));
});

test("the most pins are accepted, and pin every instruction that fits", async (t) => {
  covers(t, "instruction-pins.pinnedInstructions:max");
  const h = await conversation(t, SEQUENCE, { pins: 16 });
  for (const letter of ["Z", "A", "B"]) assert.ok(sent(h, instruction(letter)), letter);
});

test("a continuation is never pinned, however long its punctuation", async (t) => {
  covers(t, "instruction-pins#continuations-never-pinned");
  const continuation = `Please continue${".".repeat(90)}`;
  const h = await conversation(t, [instruction("Z"), filler("f0"), continuation, filler("f1"), filler("f2"), filler("f3")], { pins: 1 });
  assert.ok(sent(h, instruction("Z")), "the instruction before it is pinned instead");
  assert.ok(!sent(h, continuation));
});

test("an instruction larger than the ceiling is skipped whole and the next one that fits is pinned", async (t) => {
  covers(t, "instruction-pins#oversized-skipped");
  const big = `Instruction BIG: ${"follow every rule of the style guide. ".repeat(20)}`;
  const h = await conversation(t, [instruction("Z"), filler("f0"), big, filler("f1"), filler("f2"), filler("f3")], { pins: 1 });
  assert.ok(sent(h, instruction("Z")));
  assert.ok(!sent(h, "Instruction BIG"));
});

test("middle-out neither drops nor clips a pinned instruction", async (t) => {
  covers(t, "instruction-pins#never-clipped");
  const h = await conversation(t, [filler("f0"), instruction("A"), filler("f1"), filler("f2"), filler("f3"), filler("f4")], { strategy: "middleOut", pins: 1 });
  // Middle-out merges user messages a drop left touching: the instruction is sent whole inside one of them.
  assert.ok(sent(h, instruction("A")), "A is sent whole");
  assert.ok(!sent(h, "f1 "), "the middle went");
});

test("under summary, a pinned instruction in the span follows the summary word for word", async (t) => {
  covers(t, "instruction-pins#kept-in-summary");
  const route = { match: isSummaryCall, respond: say("## Goal\nKeep going.") };
  const h = await conversation(t, [instruction("A"), filler("f0"), filler("f1"), filler("f2"), filler("f3")], {
    strategy: "summary",
    pins: 1,
    more: ["summary-compaction", "verbatim-tail"],
    routes: [route],
    own: { "summary-compaction": { summaryStyle: "unsloth", summaryModel: "", summaryMaxTokens: 512, summaryScaleToBudget: false, summaryChunking: "none", summaryFailure: "error" } },
  });
  const summary = messagesOf(agentRequests(h).at(-1)).map(wireText).find((text) => text.startsWith("[Conversation summary]"));
  assert.ok(summary, "a summary was written");
  assert.ok(summary.includes(`${KEPT_HEADING}\n${instruction("A")}`), summary);
});

test("an agent's own number of pins overrides the harness's", async (t) => {
  covers(t, "instruction-pins.pinnedInstructions:per-agent");
  const h = await conversation(t, SEQUENCE, { pins: 0, agentOptions: { lead: { "instruction-pins": { pinnedInstructions: 2 } } } });
  assert.ok(sent(h, instruction("A")) && sent(h, instruction("B")));
});
