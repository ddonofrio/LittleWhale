// What an agent leaves behind outlives its node, through the public API: a subagent stops, the node closes, the node
// opens again with the same id and the lead's session, and the lead still reads the subagent's dialogue, context,
// and plan; a context handed to a subagent that is not running is the conversation it continues from when it is
// opened again after the reopen.
import assert from "node:assert/strict";
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { call, covers, harness, say, test, toolResults } from "../../../testing/index.mjs";

/** The features this file's harnesses mount: an end-to-end test runs exactly the features it names. */
const FEATURES = ["agent-definition", "subagents", "agent-messaging", "swarm-shared-state", "todo-list"];

const SUBAGENTS = { enabled: true, agentIds: ["coder"], parallel: 1, serial: 8, stopOthers: false };

/** The texts of a request's messages, each with its role, without the runtime's working-folder reminders. */
function messages(request) {
  return request.body.messages
    .map((message) => ({ role: message.role, text: typeof message.content === "string" ? message.content : (message.content ?? []).map((part) => part.text ?? "").join("") }))
    .filter((message) => !message.text.startsWith("<system-reminder>"));
}

/** Resolve with an agent of the node once it has no turn running. */
async function idle(h, agentId) {
  for (let tries = 0; tries < 200; tries += 1) {
    const agent = (await h.node.agents()).find((item) => item.agentId === agentId);
    if (agent && agent.status !== "running") return agent;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error(`${agentId} did not become idle.`);
}

/** Close the harness's node and open it again with the same id, continuing the lead's session. */
async function reopen(h) {
  const session = h.node.session;
  await h.node.close();
  return h.open({ id: h.node.id, session });
}

test("a stopped subagent's dialogue, context, and plan are read by name after its node closes and opens again", async (t) => {
  covers(t, "swarm-shared-state#departed-readable");
  const h = await harness(t, {
    features: FEATURES,
    id: "departed-read",
    agents: [{ tools: ["subagent", "read_dialogue", "read_context", "read_plans"] }, { id: "coder", tools: ["todo_write"] }],
    swarm: { subagents: SUBAGENTS },
    script: {
      lead: [
        call("subagent", { description: "plan", prompt: "Plan the lighthouse fix.", agent: "coder" }),
        say("The coder planned."),
        call("read_dialogue", { agent: "coder-1" }),
        call("read_context", { agent: "coder-1" }),
        call("read_plans", { agent: "coder-1" }),
        call("read_plans", {}),
        say("Read it all."),
      ],
      coder: [call("todo_write", { todos: [{ content: "Fix the lighthouse", status: "in_progress" }] }), say("Planned the fix.")],
    },
  });
  await h.send("Have the coder plan.");
  const files = await readdir(join(h.home, "nodes", "departed-read", "agents"));
  assert.ok(files.length >= 1, `the node's folder records the agents: ${files.join(", ")}`);

  const again = await reopen(h);
  const answer = await again.send({ text: "What did the coder do?" });
  assert.equal(answer.text, "Read it all.");
  const results = h.requests().slice(-4).map((request) => toolResults(request).at(-1).text);
  assert.match(results[0], /^User: [\s\S]*Plan the lighthouse fix\.\n\nAgent called todo_write\n\nAgent: Planned the fix\.$/);
  assert.match(results[1], /^coder-1's context:\n\n## System\n[\s\S]*Plan the lighthouse fix\.[\s\S]*## Assistant\nPlanned the fix\.$/);
  assert.equal(results[2], "coder-1:\n[~] Fix the lighthouse");
  assert.match(results[3], /coder-1:\n\[~\] Fix the lighthouse/);
});

test("a context handed to an agent that is not running is what it continues from when its session is opened after a reopen", async (t) => {
  covers(t, "swarm-shared-state#handover-after-reopen");
  const h = await harness(t, {
    features: FEATURES,
    id: "departed-hand",
    agents: [{ tools: ["write_context"] }, { id: "critic", prompt: "You are the critic." }],
    swarm: { agents: [{ agentId: "lead", startOnLaunch: true }, { agentId: "critic", startOnLaunch: true }] },
    options: { "agent-definition": { startAgents: "all-marked" } },
    script: { lead: [say("Started."), call("write_context", { agent: "critic-1" }), say("Handed.")], critic: [say("Critic ready."), say("Continuing from the lead.")] },
  });
  await h.send("The code word is lighthouse.");
  await h.requested(1, "critic");
  const critic = await idle(h, "critic");
  await h.send("Hand your context to the critic.");
  assert.equal(toolResults(h.requests()[2]).at(-1).text, "critic-1 is not active. It will start from your context when it is next launched.");
  assert.deepEqual(await readdir(join(h.home, "nodes", "departed-hand", "contexts")), [`${critic.session}.json`]);

  // The node closes; a node of the same id opens the critic's session.
  const id = h.node.id;
  await h.node.close();
  const again = await h.open({ id, session: critic.session });
  const answer = await again.send({ text: "Go on." });
  assert.equal(answer.text, "Continuing from the lead.");
  const after = messages(h.requests("critic").at(-1));
  assert.equal(after[0].role, "system");
  assert.match(after[1].text, /^lead handed you its context in place of your conversation\. Continue from it:\n\n[\s\S]*lighthouse/);
  assert.doesNotMatch(after.map((message) => message.text).join("\n"), /Critic ready\./);
  assert.equal(after.at(-1).text, "Go on.");
  assert.deepEqual(await readdir(join(h.home, "nodes", "departed-hand", "contexts")), [], "a taken context is removed");
});
