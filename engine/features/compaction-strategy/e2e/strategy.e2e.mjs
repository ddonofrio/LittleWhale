// The compaction-strategy feature through the public API: each strategy's marker, a checkpoint that cannot fit
// falling back to a rolling drop, middle-out's ends, merges, clips, and reply cap, two agents compacting with their
// own strategies, and by-provider on a provider of this machine.
import assert from "node:assert/strict";
import { call, covers, harness, say, test } from "../../../testing/index.mjs";
import { CLIP_MARKER } from "../rules.mjs";
import { agentRequests, CORE, contextOptions, long, messagesOf, recordsOf, smallAgent, userTexts, wireText } from "./helpers.mjs";

const turns = ["first", "second", "third", "fourth", "fifth"];
const compactions = (h, session) => recordsOf(h, "compaction-strategy", session);

/** A harness of five long turns compacting with one strategy. */
async function fiveTurns(t, strategy, features, own = {}) {
  const h = await harness(t, {
    features,
    agents: [smallAgent()],
    options: contextOptions({ "compaction-strategy": { compactionStrategy: strategy }, ...own }, features),
    script: turns.map((word) => say(`Done ${word}.`)),
  });
  for (const word of turns) await h.send(long(word));
  return h;
}

test("a rolling drop leaves its drop marker and a checkpoint its block in the system message, and nothing else", async (t) => {
  covers(t, "compaction-strategy#marker-shapes", "compaction-strategy.compactionStrategy:checkpoint");
  const rolling = await fiveTurns(t, "rolling", [...CORE, "rolling-drop"], { "rolling-drop": { dropNotice: true } });
  const dropped = messagesOf(agentRequests(rolling).at(-1));
  assert.equal(dropped.filter((message) => /^\[\d+ earlier turns? (was|were) dropped to free context\.\]$/.test(wireText(message))).length, 1);
  assert.ok(!wireText(dropped[0]).includes("<carried_forward>"));
  const features = [...CORE, "checkpoint-reset"];
  const checkpoint = await harness(t, {
    features,
    agents: [smallAgent()],
    options: contextOptions({ "compaction-strategy": { compactionStrategy: "checkpoint" } }, features),
    script: turns.map((word) => say(long(`Answer ${word}`))),
  });
  for (const word of turns) await checkpoint.send(`Instruction ${word}: keep the tone formal.`);
  assert.ok(compactions(checkpoint).some((record) => record.strategy === "checkpoint" && record.changed));
  const reset = messagesOf(agentRequests(checkpoint).at(-1));
  assert.equal(reset[0].role, "system");
  assert.match(wireText(reset[0]), /<carried_forward>[\s\S]*<\/carried_forward>$/);
  assert.ok(!reset.slice(1).some((message) => /dropped to free context|\[Conversation summary\]|carried_forward/.test(wireText(message))));
});

test("a checkpoint whose reset cannot fit is a rolling drop in the same compaction, recorded with fallback rolling", async (t) => {
  covers(t, "compaction-strategy#checkpoint-falls-back", "checkpoint-reset#too-large-falls-back");
  const features = [...CORE, "checkpoint-reset", "rolling-drop"];
  const h = await harness(t, {
    features,
    agents: [smallAgent()],
    options: contextOptions({ "compaction-strategy": { compactionStrategy: "checkpoint" } }, features),
    script: [say("One."), say("Two."), say("Three.")],
  });
  await h.send(long("first", 1200));
  await h.send(long("second", 1200));
  await h.send(long("huge", 7000));
  const record = compactions(h).find((item) => item.fallback === "rolling");
  assert.ok(record, "the compaction fell back to a rolling drop");
  assert.equal(record.strategy, "checkpoint");
  assert.equal(record.changed, true);
  assert.ok(!userTexts(agentRequests(h).at(-1)).some((text) => text.startsWith("first")));
});

test("middle-out keeps node 0, the first turn, and the end, merges touching user messages, clips the middle, and caps the reply", async (t) => {
  covers(t, "compaction-strategy#middle-out-keeps-ends", "compaction-strategy#middle-out-caps-reply", "compaction-strategy.compactionStrategy:middleOut");
  const h = await harness(t, {
    features: CORE,
    agents: [smallAgent({ contextWindow: 8000, maxOutput: 4000 })],
    options: contextOptions({ "compaction-strategy": { compactionStrategy: "middleOut" } }, CORE),
    script: [say("One."), say("Two."), say("Three.")],
  });
  await h.send("first: remember the word apple");
  const middle = `middle ${"m".repeat(9993)}`;
  await h.send(middle);
  await h.send(long("last", 14000));
  assert.ok(compactions(h).some((record) => record.strategy === "middleOut" && record.changed));
  const request = agentRequests(h).at(-1);
  const messages = messagesOf(request);
  assert.equal(messages[0].role, "system");
  assert.ok(wireText(messages[1]).startsWith("first: remember the word apple"), "the first turn stays");
  assert.ok(wireText(messages.at(-1)).startsWith("last "), "the end stays");
  for (let index = 1; index < messages.length; index += 1) assert.ok(!(messages[index].role === "user" && messages[index - 1].role === "user"), "no two user messages touch");
  const clipped = middle.slice(0, 1500) + CLIP_MARKER + middle.slice(-1500);
  assert.ok(messages.some((message) => wireText(message).includes(clipped)), "the long message is clipped to 1500 + marker + 1500");
  // The reply's cap: max(1024, a quarter of 8000); the runtime may already ask for less.
  const record = compactions(h).find((item) => item.strategy === "middleOut");
  assert.equal(record.detail.replyCap, 2000);
  assert.ok((request.body.max_completion_tokens ?? request.body.max_tokens) <= 2000);
});

test("when one clip round is not enough, middle-out clips again to 400 + marker + 400", async (t) => {
  covers(t, "compaction-strategy#middle-out-keeps-ends");
  const h = await harness(t, {
    features: CORE,
    agents: [smallAgent({ maxOutput: 400 })],
    options: contextOptions({ "compaction-strategy": { compactionStrategy: "middleOut" } }, CORE),
    script: [say("One."), say("Two."), say("Three.")],
  });
  await h.send("first: remember the word apple");
  const middle = `middle ${"m".repeat(9993)}`;
  await h.send(middle);
  await h.send(long("last", 10000));
  const clipped = middle.slice(0, 400) + CLIP_MARKER + middle.slice(-400);
  assert.ok(messagesOf(agentRequests(h).at(-1)).some((message) => wireText(message).includes(clipped)));
});

test("agents of one harness compact with their own strategies", async (t) => {
  covers(t, "compaction-strategy#per-agent-strategies", "compaction-strategy.compactionStrategy:per-agent");
  const features = [...CORE, "rolling-drop", "checkpoint-reset", "agent-definition"];
  const page = "p".repeat(2000);
  const reads = ["a.txt", "b.txt", "c.txt", "d.txt"].map((file) => call("read", { file_path: file }));
  const h = await harness(t, {
    features,
    agents: [smallAgent({ tools: ["read"] }), smallAgent({ id: "critic", tools: ["read"] })],
    swarm: { agents: [{ agentId: "lead", startOnLaunch: true }, { agentId: "critic", startOnLaunch: true }] },
    files: { "a.txt": page, "b.txt": page, "c.txt": page, "d.txt": page },
    options: { ...contextOptions({ "compaction-strategy": { compactionStrategy: "rolling" } }, features), "agent-definition": { startAgents: "all-marked" } },
    agentOptions: { critic: { "compaction-strategy": { compactionStrategy: "checkpoint" } } },
    script: { lead: [...reads, say("Lead done.")], critic: [...reads, say("Critic done.")] },
  });
  await h.send("Read the four files.");
  await h.requested(5, "critic");
  const critic = (await h.node.agents()).find((agent) => agent.agentId === "critic");
  if (!compactions(h, critic.session).length) await h.next("session", (event) => event.session === critic.session && event.event.type === "plugin:littlewhale/compaction-strategy");
  assert.ok(compactions(h).length > 0 && compactions(h).every((record) => record.strategy === "rolling"));
  assert.ok(compactions(h, critic.session).every((record) => record.strategy === "checkpoint"));
});

test("by provider is a checkpoint for a provider on this machine", async (t) => {
  covers(t, "compaction-strategy#by-provider", "compaction-strategy.compactionStrategy:by-provider");
  const h = await fiveTurns(t, "by-provider", [...CORE, "checkpoint-reset", "summary-compaction"]);
  const records = compactions(h);
  assert.ok(records.length > 0);
  assert.ok(records.every((record) => record.strategy === "checkpoint"));
});
