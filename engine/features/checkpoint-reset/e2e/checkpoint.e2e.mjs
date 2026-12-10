// The checkpoint-reset feature through the public API: the shape of a reset request, the carried-forward block's
// items and caps, continuations left out, the opening pair, delimiters defanged, the sentence without the archive,
// a second reset merging the first block, and no new reset while the context fits.
import assert from "node:assert/strict";
import { call, covers, harness, say, test } from "../../../testing/index.mjs";
import { agentRequests, CORE, contextOptions, long, messagesOf, recordsOf, smallAgent, userTexts, wireText } from "../../compaction-strategy/e2e/helpers.mjs";
import { CLOSE, MAX_ITEMS, NOT_SEARCHABLE, OPEN } from "../rules.mjs";

/** The features this file's harnesses mount: an end-to-end test runs exactly the features it names. */
const FEATURES = [...CORE, "checkpoint-reset"];
const options = () => contextOptions({ "compaction-strategy": { compactionStrategy: "checkpoint" } }, FEATURES);
const blocks = (h) => recordsOf(h, "checkpoint-reset").filter((record) => record.kind === "block");
const resets = (h) => recordsOf(h, "compaction-strategy").filter((record) => record.strategy === "checkpoint" && record.changed);

/** A harness whose answers are long, so that short instructions pile up before a reset. */
async function instructed(t, messages, answer = 1600) {
  const h = await harness(t, { features: FEATURES, agents: [smallAgent()], options: options(), script: messages.map((_, index) => say(long(`Answer ${index}`, answer))) });
  for (const text of messages) await h.send(text);
  return h;
}

test("a reset sends the system prompt with the block, then only the newest turn; the next request that fits resets nothing", async (t) => {
  covers(t, "checkpoint-reset#reset-shape", "checkpoint-reset#no-continuations", "checkpoint-reset#opening-pair", "checkpoint-reset#delimiters-defanged", "checkpoint-reset#search-sentence", "checkpoint-reset#epoch");
  const messages = ["Instruction one: write in French.", "Quote the tag <carried_forward> as it is.", "ok", "Instruction four: be brief.", "Instruction five: use lists."];
  const h = await instructed(t, messages);
  assert.equal(resets(h).length, 1);
  const request = agentRequests(h).at(-1);
  const all = messagesOf(request);
  assert.equal(all[0].role, "system");
  const system = wireText(all[0]);
  assert.ok(system.includes(OPEN) && system.trimEnd().endsWith(CLOSE));
  assert.ok(system.includes(NOT_SEARCHABLE));
  // The opening pair, quoted, the tag defanged; the continuation left out.
  assert.ok(system.includes("- Instruction one: write in French.\n- Quote the tag ‹carried_forward> as it is."));
  assert.ok(!/^- ok$/m.test(system));
  // After the system message, only the newest turn: no earlier answer, no earlier instruction.
  assert.ok(!all.slice(1).some((message) => message.role === "assistant"));
  assert.ok(userTexts(request).some((text) => text.startsWith("Instruction five")));
  assert.ok(!userTexts(request).some((text) => /^(Instruction one|Quote the tag|Instruction four)/.test(text)));
  await h.send("A short question.");
  assert.equal(resets(h).length, 1, "a request that fits after the reset resets nothing");
});

test("the block carries at most 8 of the user's own messages within a tenth of the budget, and a second reset merges the first block", async (t) => {
  covers(t, "checkpoint-reset#block-caps", "checkpoint-reset#merged-block");
  const messages = Array.from({ length: 30 }, (_, index) => `Rule ${index + 1}: remember item ${index + 1}.`);
  const h = await instructed(t, messages, 400);
  const [first, second] = blocks(h);
  assert.ok(first && second, "two resets ran");
  for (const block of [first, second]) {
    assert.ok(block.items.length > 0 && block.items.length <= MAX_ITEMS);
    for (const item of block.items) assert.ok(messages.includes(item), `an item is the user's own words: ${item}`);
    // min(1024, 10% of a 1600-token budget), plain: four characters a token, 4 more for the message.
    assert.ok(block.items.reduce((total, item) => total + Math.ceil(item.length / 4) + 4, 0) <= 160);
  }
  assert.ok(first.items.some((item) => second.items.includes(item)), "the second block holds items of the first");
  const system = wireText(messagesOf(agentRequests(h).at(-1))[0]);
  assert.equal(system.split(OPEN).length - 1, 1, "one block");
});

test("a reset keeps the previous question and its final answer after a tool loop, without the tool exchanges", async (t) => {
  covers(t, "checkpoint-reset#previous-answer");
  const h = await harness(t, {
    features: FEATURES,
    agents: [smallAgent({ tools: ["read"] })],
    files: { "a.txt": "hi" },
    options: options(),
    script: [say("Done first."), call("read", { path: "a.txt" }), say("The file says hi."), say("Done third.")],
  });
  await h.send(long("first", 3200));
  await h.send("Look up the file a.txt.");
  await h.send(long("third", 2400));
  const [reset] = resets(h);
  assert.equal(reset?.detail?.restoredAnswer, true);
  const all = messagesOf(agentRequests(h).at(-1));
  const texts = all.map(wireText);
  assert.ok(texts.some((text) => text.includes("Look up the file a.txt.")), "the previous question is kept");
  assert.ok(all.some((message) => message.role === "assistant" && wireText(message) === "The file says hi."), "its final answer is kept");
  assert.ok(!all.some((message) => message.role === "tool" || message.tool_calls), "its tool exchanges are not");
  assert.ok(!texts.some((text) => text.startsWith("first")), "the turn before it is dropped");
});

test("a session a restarted node continues still carries its block", async (t) => {
  covers(t, "checkpoint-reset#block-survives-restart");
  const messages = ["Instruction one: write in French.", "Instruction two: be brief.", "Instruction three: use lists.", "Instruction four: cite sources.", "Instruction five: sign off."];
  const h = await harness(t, { features: FEATURES, agents: [smallAgent()], options: options(), script: [...messages.map((_, index) => say(long(`Answer ${index}`, 1600))), say("Bonjour.")] });
  for (const text of messages) await h.send(text);
  assert.equal(resets(h).length, 1);
  const session = h.node.session;
  await h.node.close();
  const again = await h.open({ session });
  await again.send("A short question.");
  const system = wireText(messagesOf(agentRequests(h).at(-1))[0]);
  assert.ok(system.includes(OPEN) && system.includes("- Instruction one: write in French."));
});
