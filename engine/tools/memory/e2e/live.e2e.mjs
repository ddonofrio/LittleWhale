// The memory family on a live small model: asked in plain words, the model writes, reads, and removes keys of the
// swarm's episodic memory, and reads, hands over, and resets another agent's context. Runs with
// LITTLEWHALE_E2E=live or all, and is skipped without an OpenRouter key.
import assert from "node:assert/strict";
import { covers, liveHarness, liveTest } from "../../../testing/index.mjs";

/** The features this file's harnesses mount: an end-to-end test runs exactly the features it names. */
const FEATURES = ["agent-definition", "subagents", "agent-messaging", "swarm-shared-state"];

const MEMORY_TOOLS = ["memory_read", "memory_write", "memory_delete"];
const CONTEXT_TOOLS = ["read_context", "write_context", "read_compacted_context", "write_compacted_context", "reset_context", "read_dialogue", "list_agents"];

/** The tool calls the node's sessions logged, by name, every agent's. */
function calledTools(h) {
  return h.events.filter((event) => event.type === "session" && event.event?.type === "tool/call").map((event) => event.event.data.name);
}

/** The result texts of one tool's calls, every agent's. */
function resultsOf(h, name) {
  const calls = new Map(h.events.filter((event) => event.type === "session" && event.event?.type === "tool/call").map((event) => [event.event.data.callId, event.event.data.name]));
  return h.events
    .filter((event) => event.type === "session" && event.event?.type === "tool/result" && calls.get(event.event.data?.message?.toolCallId) === name)
    .map((event) => (event.event.data.message.content ?? []).map((part) => part.text ?? "").join(""));
}

/** Resolve once every agent of the node has no turn running. */
async function settled(h) {
  for (let tries = 0; tries < 2400; tries += 1) {
    const agents = await h.node.agents();
    if (agents.every((agent) => agent.status !== "running")) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

/** A lead with the context tools and a critic, both started on a first message the critic answers. */
async function withCritic(t, live) {
  const h = await liveHarness(
    t,
    {
      features: FEATURES,
      agents: [
        { tools: CONTEXT_TOOLS, prompt: "You lead a small team. Use your tools when asked, then answer in one short sentence." },
        { id: "critic", prompt: "You are a critic. Answer in one short sentence." },
      ],
      swarm: { agents: [{ agentId: "lead", startOnLaunch: true }, { agentId: "critic", startOnLaunch: true }] },
      options: { "agent-definition": { startAgents: "all-marked" } },
    },
    live,
  );
  await h.send("The code word is narwhal. Reply with just OK.");
  await settled(h);
  return h;
}

liveTest("a live small model writes a key, reads it back, and removes it", async (t, live) => {
  covers(t, "tool.memory_write:live", "tool.memory_read:live", "tool.memory_delete:live");
  const h = await liveHarness(t, { features: FEATURES, agents: [{ tools: MEMORY_TOOLS, prompt: "You keep the team's shared memory with your memory tools." }] }, live);
  const answer = await h.send('Write the key "colour" with the value "teal" to memory, then read the key "colour" back, then delete the key "colour". Tell me the value you read.');
  assert.equal(answer.error, false, answer.text);
  const calls = calledTools(h);
  for (const name of MEMORY_TOOLS) assert.ok(calls.includes(name), `the model called ${calls.join(", ") || "no tool"}`);
  assert.ok(resultsOf(h, "memory_read").some((text) => /teal/.test(text)));
  assert.match(answer.text, /teal/i);
});

liveTest("a live small model reads another agent's context and its dialogue", async (t, live) => {
  covers(t, "tool.read_context:live", "tool.read_dialogue:live");
  const h = await withCritic(t, live);
  const answer = await h.send("Call read_context for the agent critic-1, then call read_dialogue for critic-1. Then tell me the code word you saw.");
  assert.equal(answer.error, false, answer.text);
  const calls = calledTools(h);
  assert.ok(calls.includes("read_context") && calls.includes("read_dialogue"), `the model called ${calls.join(", ")}`);
  assert.ok(resultsOf(h, "read_dialogue").some((text) => /narwhal/.test(text)));
});

liveTest("a live small model reads a compacted summary of another agent's context", async (t, live) => {
  covers(t, "tool.read_compacted_context:live");
  const h = await withCritic(t, live);
  const answer = await h.send("Call read_compacted_context for the agent critic-1 and tell me in one sentence what it says.");
  assert.equal(answer.error, false, answer.text);
  assert.ok(calledTools(h).includes("read_compacted_context"), calledTools(h).join(", "));
  assert.match(resultsOf(h, "read_compacted_context").join("\n"), /^critic-1's compacted context:/m);
});

liveTest("a live small model hands its context, then a compacted one, to another agent, and resets it", async (t, live) => {
  covers(t, "tool.write_context:live", "tool.write_compacted_context:live", "tool.reset_context:live");
  const h = await withCritic(t, live);
  const answer = await h.send("Call write_context for critic-1. Then call write_compacted_context for critic-1. Then call reset_context for critic-1. Then say done.");
  assert.equal(answer.error, false, answer.text);
  const calls = calledTools(h);
  for (const name of ["write_context", "write_compacted_context", "reset_context"]) assert.ok(calls.includes(name), `the model called ${calls.join(", ")}`);
  assert.match(resultsOf(h, "reset_context").join("\n"), /critic-1/);
});
