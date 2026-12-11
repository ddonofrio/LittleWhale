// The memory family's tools that read another agent's conversation, through the public API: its whole context,
// a context too large for the reader's window, a compacted summary written by the reader's model, its dialogue,
// and a name that is no agent of the node.
import assert from "node:assert/strict";
import { call, covers, harness, say, test, toolResults } from "../../../testing/index.mjs";

/** The features this file's harnesses mount: an end-to-end test runs exactly the features it names. */
const FEATURES = ["agent-definition", "subagents", "agent-messaging", "swarm-shared-state"];

/** Resolve once an agent of the node has no turn running. */
async function idle(h, agentId) {
  for (let tries = 0; tries < 200; tries += 1) {
    const agent = (await h.node.agents()).find((item) => item.agentId === agentId);
    if (agent && agent.status !== "running") return agent;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error(`${agentId} did not become idle.`);
}

/** A harness whose lead and critic both start on `first`, then whose lead runs `leadScript` on a second message. */
async function readCritic(t, tools, leadScript, first = "Review the release notes.") {
  const h = await harness(t, {
    features: FEATURES,
    agents: [{ tools }, { id: "critic", prompt: "You are the critic.", tools: ["list_agents"] }],
    swarm: { agents: [{ agentId: "lead", startOnLaunch: true }, { agentId: "critic", startOnLaunch: true }] },
    options: { "agent-definition": { startAgents: "all-marked" } },
    script: { lead: [say("Started."), ...leadScript], critic: [call("list_agents", {}), say("The notes miss the date.")] },
  });
  await h.send(first);
  await h.requested(2, "critic");
  await idle(h, "critic");
  await h.send("Read the critic.");
  return h;
}

/** The tool results of the lead's second turn, in order. */
const results = (h) => h.requests().slice(2).map((request) => toolResults(request).at(-1)?.text ?? "");

test("read_context loads another agent's whole context, tool calls and results included; an unknown name is refused", async (t) => {
  covers(t, "tool.read_context:valid", "tool.read_context:failure");
  const h = await readCritic(t, ["read_context"], [call("read_context", { agent: "critic-1" }), call("read_context", { agent: "ghost" }), say("Read.")]);
  const [context, unknown] = results(h);
  assert.match(context, /^critic-1's context:\n\n## System\nYou are the critic\.\n\n## User\nReview the release notes\./);
  assert.match(context, /## Assistant\n\[tool call list_agents\] \{\}/);
  assert.match(context, /## Tool result\n/);
  assert.match(context, /## Assistant\nThe notes miss the date\.$/);
  assert.match(unknown, /No agent is named ghost\. Call list_agents for the names of the agents you can reach\./);
});

test("read_context refuses a context too large for the reader's window, and says to read the compacted context instead", async (t) => {
  covers(t, "tool.read_context:limits");
  // About 25 000 tokens: with the 8 192 kept free, more than the scripted model's 32 000.
  const h = await readCritic(t, ["read_context"], [call("read_context", { agent: "critic-1" }), say("Too large.")], `Review this: ${"lorem ipsum ".repeat(8500)}`);
  const [refused] = results(h);
  assert.match(refused, /critic-1's context is about \d+ tokens and your window is 32000, so it does not fit even with your conversation compacted\. Read its compacted context or its dialogue instead\./);
});

test("read_compacted_context returns a summary of another agent's context written by the reader's own model", async (t) => {
  covers(t, "tool.read_compacted_context:valid");
  const h = await readCritic(t, ["read_compacted_context"], [call("read_compacted_context", { agent: "critic-1" }), say("- The critic found the date missing."), say("Read.")]);
  const summary = h.requests()[2];
  assert.equal(summary.body.messages.length, 1);
  assert.match(JSON.stringify(summary.body.messages[0].content), /You are the critic\.[\s\S]*Condense the conversation above/);
  assert.equal(toolResults(h.requests()[3]).at(-1).text, "critic-1's compacted context:\n\n- The critic found the date missing.");
});

test("read_dialogue returns what another agent and its user said, with tool calls named; an unknown name is refused", async (t) => {
  covers(t, "tool.read_dialogue:valid", "tool.read_dialogue:failure");
  const h = await readCritic(t, ["read_dialogue"], [call("read_dialogue", { agent: "critic-1" }), call("read_dialogue", { agent: "ghost" }), say("Read.")]);
  const [dialogue, unknown] = results(h);
  assert.equal(dialogue, "User: Review the release notes.\n\nAgent called list_agents\n\nAgent: The notes miss the date.");
  assert.match(unknown, /No agent is named ghost\./);
});
