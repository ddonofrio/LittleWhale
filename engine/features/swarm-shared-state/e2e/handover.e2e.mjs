// Handing a context over and resetting one, through the public API: a working subagent takes the lead's context
// from its next step in one priced replacement that keeps tool calls with their results; a root agent that is not
// working takes a handed context, a compacted one, or a reset at its next turn; and the refusals of handing a
// context to oneself and resetting oneself.
import assert from "node:assert/strict";
import { call, covers, harness, say, test, toolResults } from "../../../testing/index.mjs";

/** The features this file's harnesses mount: an end-to-end test runs exactly the features it names. */
const FEATURES = ["agent-definition", "subagents", "agent-messaging", "swarm-shared-state"];

const SUBAGENTS = { enabled: true, agentIds: ["coder"], parallel: 2, serial: 8, stopOthers: false };

/** The texts of a request's messages, each with its role, without the runtime's working-folder reminders. */
function messages(request) {
  return request.body.messages
    .map((message) => ({ role: message.role, text: typeof message.content === "string" ? message.content : (message.content ?? []).map((part) => part.text ?? "").join("") }))
    .filter((message) => !message.text.startsWith("<system-reminder>"));
}

/** Resolve once an agent of the node has no turn running. */
async function idle(h, agentId) {
  for (let tries = 0; tries < 200; tries += 1) {
    const agent = (await h.node.agents()).find((item) => item.agentId === agentId);
    if (agent && agent.status !== "running") return agent;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error(`${agentId} did not become idle.`);
}

/** A harness whose lead and critic both start, and whose critic has answered the first message. */
async function withCritic(t, leadTools, leadScript, criticScript = [say("Critic ready."), say("Continuing.")]) {
  const h = await harness(t, {
    features: FEATURES,
    agents: [{ tools: leadTools }, { id: "critic", prompt: "You are the critic." }],
    swarm: { agents: [{ agentId: "lead", startOnLaunch: true }, { agentId: "critic", startOnLaunch: true }] },
    options: { "agent-definition": { startAgents: "all-marked" } },
    script: { lead: [say("Started."), ...leadScript], critic: criticScript },
  });
  await h.send("Review the release notes.");
  await h.requested(1, "critic");
  await idle(h, "critic");
  return h;
}

test("a context handed to a working subagent replaces its conversation from its next step, in one priced replacement that keeps calls with their results", async (t) => {
  covers(t, "swarm-shared-state#handover-running");
  // The handover waits until the coder has started; the coder's first answer waits until the handover is done (the
  // lead's next request follows its result), so the coder is working when its context is replaced.
  let h;
  h = await harness(t, {
    features: FEATURES,
    agents: [{ tools: ["subagent", "write_context"] }, { id: "coder", tools: ["list_agents"] }],
    swarm: { subagents: SUBAGENTS },
    options: { subagents: { subagentResult: "background" } },
    script: {
      lead: [
        call("subagent", { description: "count", prompt: "Count the agents.", agent: "coder" }),
        call("write_context", { agent: "coder-1" }, { text: "Handing over.", until: () => h.requested(1, "coder") }),
        say("Handed."),
        say("Thanks."),
      ],
      coder: [call("list_agents", {}, { text: "Looking at who is here, slowly and with care.", until: () => h.requested(3) }), say("Continuing from the lead.")],
    },
  });
  await h.send("The code word is lighthouse. Launch the coder, then hand it your context.");
  await h.requested(2, "coder");
  assert.equal(toolResults(h.requests()[2]).at(-1).text, "coder-1 continues from your context from its next step.");

  const after = messages(h.requests("coder")[1]);
  assert.deepEqual(after.map((message) => message.role), ["system", "user"]);
  assert.match(after[1].text, /^lead handed you its context in place of your conversation\. Continue from it:\n\n## User\n[\s\S]*lighthouse/);
  assert.doesNotMatch(after[1].text, /Looking at who is here/);

  const coder = (await h.node.agents()).find((agent) => agent.agentId === "coder") ?? null;
  const session = coder?.session ?? h.events.find((event) => event.type === "agent" && event.agentId === "coder")?.session;
  const events = h.sessionEvents(session);
  const at = events.findIndex((event) => event.type === "user/message" && event.surfaceOp?.op === "replace");
  assert.ok(at > 0, "the coder's log holds a replacement");
  const [price, replacement] = [events[at - 1], events[at]];
  assert.equal(price.type, "compaction/prune");
  assert.deepEqual(price.data.shadowedSeqs, replacement.sourceEventSeqs);
  assert.deepEqual(price.data.shadowedRange, { start: replacement.surfaceOp.startSeq, end: replacement.surfaceOp.endSeq });
  assert.ok(price.data.shadowedTokenCount > 0);
  const shadowed = new Set(replacement.sourceEventSeqs);
  const assistant = events.find((event) => event.type === "assistant/message" && event.data.message.content.some((part) => part.type === "tool-call"));
  const result = events.find((event) => event.type === "tool/result");
  assert.ok(shadowed.has(assistant.seq) && shadowed.has(result.seq), "the call and its result are replaced together");
  const first = events.find((event) => event.type === "user/message");
  assert.ok(shadowed.has(first.seq), "the coder's first message is replaced");
});

test("a context handed to an agent that is not working waits, and the agent starts its next turn from it", async (t) => {
  covers(t, "swarm-shared-state#handover-idle", "tool.write_context:valid", "tool.write_context:failure");
  const h = await withCritic(t, ["write_context", "send_message"], [
    call("write_context", { agent: "lead" }),
    call("write_context", { agent: "critic-1" }),
    call("send_message", { agent: "critic-1", message: "Go on from there." }),
    say("Sent."),
  ]);
  await h.send("The code word is lighthouse. Hand your context to the critic.");
  await h.requested(2, "critic");
  const [, , self, handed] = h.requests();
  assert.match(toolResults(self).at(-1).text, /You cannot hand your context to yourself\./);
  assert.equal(toolResults(handed).at(-1).text, "critic-1 is not active. It will start from your context when it is next launched.");
  const after = messages(h.requests("critic")[1]);
  assert.equal(after[0].role, "system");
  assert.match(after[1].text, /^lead handed you its context in place of your conversation\. Continue from it:\n\n[\s\S]*lighthouse/);
  assert.doesNotMatch(after.map((message) => message.text).join("\n"), /Critic ready\./);
  assert.match(after.at(-1).text, /Go on from there\./);
});

test("a compacted context, written by the caller's model, is handed over in place of the receiver's conversation", async (t) => {
  covers(t, "tool.write_compacted_context:valid");
  const h = await withCritic(t, ["write_compacted_context", "send_message"], [
    call("write_compacted_context", { agent: "critic-1" }),
    say("- Request and intent: review the release notes, code word lighthouse."),
    call("send_message", { agent: "critic-1", message: "Continue." }),
    say("Sent."),
  ]);
  await h.send("The code word is lighthouse. Hand the critic a summary.");
  await h.requested(2, "critic");
  const summary = h.requests()[2];
  assert.match(messages(summary).at(-1).text, /Condense the conversation above into a summary another agent can continue from\./);
  assert.equal(toolResults(h.requests()[3]).at(-1).text, "critic-1 is not active. It will start from your compacted context when it is next launched.");
  const after = messages(h.requests("critic")[1]);
  assert.equal(after[1].text, "lead handed you its compacted context in place of your conversation. Continue from it:\n\n- Request and intent: review the release notes, code word lighthouse.");
});

test("a reset agent continues from its system prompt and a message saying its conversation was reset", async (t) => {
  covers(t, "swarm-shared-state#reset", "tool.reset_context:valid", "tool.reset_context:failure");
  const h = await withCritic(t, ["reset_context", "send_message"], [
    call("reset_context", { agent: "lead" }),
    call("reset_context", { agent: "critic-1" }),
    call("send_message", { agent: "critic-1", message: "Start over." }),
    say("Sent."),
  ]);
  await h.send("Reset the critic.");
  await h.requested(2, "critic");
  const [, , self, reset] = h.requests();
  assert.match(toolResults(self).at(-1).text, /You cannot reset your own context\./);
  assert.equal(toolResults(reset).at(-1).text, "critic-1 is not active. It will start from its original context when it is next launched.");
  const after = messages(h.requests("critic")[1]);
  assert.equal(after[0].role, "system");
  assert.equal(after[1].text, "Your conversation was reset. Continue from your instructions.");
  assert.doesNotMatch(after.map((message) => message.text).join("\n"), /Critic ready\.|release notes/);
  assert.match(after.at(-1).text, /Start over\./);
});
