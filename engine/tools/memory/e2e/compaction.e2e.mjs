// read_context with the engine's compaction: a context that fits the reader's window only once the reader's own
// conversation is compacted is read after a compaction; one that would not fit even then is refused, and nothing is
// compacted.
import assert from "node:assert/strict";
import { call, covers, harness, say, test, toolResults } from "../../../testing/index.mjs";
import { SCRIPTED } from "../../../testing/harness.mjs";
import { contextOptions } from "../../../features/compaction-strategy/e2e/helpers.mjs";

/** The memory family's features, and the compaction features read_context compacts with. */
const COMPACTION = ["token-budget", "compaction-triggers", "compaction-strategy", "rolling-drop"];
const FEATURES = ["agent-definition", "subagents", "agent-messaging", "swarm-shared-state", ...COMPACTION];

/** Resolve once an agent's first turn has ended, from its session log. */
async function turnEnded(h, agentId) {
  const agent = (await h.node.agents()).find((item) => item.agentId === agentId);
  if (h.sessionEvents(agent.session).some((event) => event.type === "turn/end")) return;
  await h.next("session", (event) => event.session === agent.session && event.event.type === "turn/end");
}

/**
 * The lead (a 20,000-token window) and the critic both take `first`; then the lead reads the critic's context. The
 * reader keeps 8192 tokens free, so a critic of about `first` fits alone, but not beside the lead's own copy of it.
 */
async function readCritic(t, first) {
  const h = await harness(t, {
    features: FEATURES,
    agents: [
      { tools: ["read_context"], models: [{ providerId: SCRIPTED.provider, modelId: "lead", contextWindow: 20000, maxOutput: 1000 }] },
      { id: "critic", prompt: "You are the critic." },
    ],
    swarm: { agents: [{ agentId: "lead", startOnLaunch: true }, { agentId: "critic", startOnLaunch: true }] },
    options: { ...contextOptions({ "compaction-strategy": { compactionStrategy: "rolling" } }, COMPACTION), "agent-definition": { startAgents: "all-marked" } },
    script: { lead: [say("Started."), call("read_context", { agent: "critic-1" }), say("Read.")], critic: [say("Noted.")] },
  });
  await h.send(first);
  await h.requested(1, "critic");
  await turnEnded(h, "critic");
  await h.send("Read the critic.");
  return h;
}

const compactions = (h) => h.sessionEvents().filter((event) => event.type === "plugin:littlewhale/compaction-strategy").map((event) => event.data);

test("a context that fits only after the reader compacts its own conversation is read after a compaction", async (t) => {
  covers(t, "tool.read_context:compact-first");
  // About 7000 tokens each: alone it fits 20,000 less 8192; beside the lead's own copy it does not.
  const h = await readCritic(t, `Review this: ${"lorem ipsum ".repeat(2300)}`);
  const result = toolResults(h.requests().at(-1)).at(-1).text;
  assert.match(result, /^critic-1's context:\n\n## System\nYou are the critic\./);
  const [record] = compactions(h);
  assert.equal(record.reason, "read-context");
  assert.equal(record.changed, true);
  assert.ok(!JSON.stringify(h.requests().at(-1).body.messages.slice(0, -2)).includes("Review this"), "the lead's first turn was dropped");
});

test("a context that would not fit even with the reader's conversation compacted is refused, and nothing is compacted", async (t) => {
  covers(t, "tool.read_context:limits");
  const h = await readCritic(t, `Review this: ${"lorem ipsum ".repeat(4500)}`);
  assert.match(toolResults(h.requests().at(-1)).at(-1).text, /does not fit even with your conversation compacted/);
  assert.equal(compactions(h).length, 0);
  assert.ok(!h.sessionEvents().some((event) => event.type === "compaction/prune"));
});
