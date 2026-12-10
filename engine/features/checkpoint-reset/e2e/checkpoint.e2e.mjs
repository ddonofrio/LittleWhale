// The checkpoint-reset feature through the public API: the shape of a reset request, the carried-forward block's
// items and caps, continuations left out, the opening pair, delimiters defanged, the sentence without the archive,
// a second reset merging the first block, and no new reset while the context fits.
import assert from "node:assert/strict";
import { covers, harness, say, test } from "../../../testing/index.mjs";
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
