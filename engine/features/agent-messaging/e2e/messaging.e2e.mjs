// The agent-messaging feature through the public API: messages to a working agent, an idle one, and a root agent
// of another swarm; unknown names; list_agents; waiting for an agent; who may stop whom; and the user's messages
// and stops reaching one subagent, with or without a notice to its parent.
import assert from "node:assert/strict";
import { call, covers, harness, hang, say, test, toolNames, toolResults } from "../../../testing/index.mjs";

/** The features this file's harnesses mount: an end-to-end test runs exactly the features it names. */
const FEATURES = ["agent-definition", "subagents", "agent-messaging"];

const SUBAGENTS = { enabled: true, agentIds: ["coder"], parallel: 2, serial: 8, stopOthers: false };
const launch = (extra = {}) => call("subagent", { description: "fix the bug", prompt: "Fix the bug.", agent: "coder", ...extra });
const TOOLS = ["subagent", "send_message", "list_agents", "wait_agent", "interrupt_agent"];

/** The text of the last tool result in an agent's request at an index. */
const resultAt = (h, index, agentId = "lead") => toolResults(h.requests(agentId)[index]).at(-1)?.text ?? "";

/** The session of the first agent of an agent id the node started. */
const sessionOf = (h, agentId) => h.eventsOf("agent").find((event) => event.agentId === agentId && event.change === "started")?.session;

/** Resolve once a condition holds, polling. */
async function until(check, timeoutMs = 10_000) {
  const deadline = Date.now() + timeoutMs;
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error("The condition did not hold in time.");
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

test("a message to a working agent appears in its next request", async (t) => {
  covers(t, "agent-messaging#message-running", "tool.send_message:valid", "preset:littlewhale");
  // The coder's first answer waits until the lead has sent its message, so the coder is working when it arrives.
  const sent = Promise.withResolvers();
  const h = await harness(t, {
    features: FEATURES,
    preset: "littlewhale",
    agents: [{ tools: TOOLS }, { id: "coder", tools: ["list_agents"] }],
    swarm: { subagents: SUBAGENTS },
    options: { subagents: { subagentResult: "background" } },
    script: {
      lead: [launch(), call("send_message", { agent: "coder-1", message: "Use the blue paint." }), () => (sent.resolve(), say("Sent."))],
      coder: [call("list_agents", {}, { until: () => sent.promise }), say("Painted.")],
    },
  });
  await h.send("Go.");
  assert.match(resultAt(h, 2), /^Delivered to coder-1; it reads the message at its next step\.$/);
  await h.requested(2, "coder");
  const second = JSON.stringify(h.requests("coder")[1].body.messages);
  assert.match(second, /Agent lead sent a message: /);
  assert.match(second, /Use the blue paint\./);
});

test("a message to an idle agent starts a turn that carries it", async (t) => {
  covers(t, "agent-messaging#message-idle");
  const h = await harness(t, {
    features: FEATURES,
    agents: [{ tools: TOOLS }, { id: "coder" }],
    swarm: { subagents: SUBAGENTS },
    script: { lead: [launch(), call("send_message", { agent: "coder-1", message: "One more thing." }), say("Sent.")], coder: [say("Fixed."), say("Did the other thing.")] },
  });
  await h.send("Go.");
  assert.match(resultAt(h, 2), /^Delivered to coder-1/);
  await h.requested(2, "coder");
  assert.match(JSON.stringify(h.requests("coder")[1].body.messages), /One more thing\./);
});

test("an agent messages a root agent of another swarm by name", async (t) => {
  covers(t, "agent-messaging#message-other-swarm");
  // The lead's message waits until the scout has started and answered its first request.
  let h;
  h = await harness(t, {
    features: FEATURES,
    agents: [{ tools: ["send_message"] }, { id: "scout" }],
    swarms: [
      { id: "home", name: "Home", agents: [{ agentId: "lead", startOnLaunch: true }] },
      { id: "away", name: "Away", agents: [{ agentId: "scout", startOnLaunch: true }] },
    ],
    script: { lead: [call("send_message", { agent: "scout-1", message: "Report back." }, { until: () => h.requested(1, "scout") }), say("Sent.")], scout: [say("Scouting."), say("Reporting.")] },
  });
  await h.send("Go.");
  assert.match(resultAt(h, 1), /^Delivered to scout-1/);
  await h.requested(2, "scout");
  assert.match(JSON.stringify(h.requests("scout")[1].body.messages), /Agent lead sent a message: [\s\S]*Report back\./);
});

test("a message to an unknown name is refused with a text pointing to list_agents; one without a message by the schema", async (t) => {
  covers(t, "agent-messaging#unknown-name", "tool.send_message:unknown-agent", "tool.send_message:invalid-arguments");
  const h = await harness(t, {
    features: FEATURES,
    agents: [{ tools: ["send_message"] }],
    script: [call("send_message", { agent: "ghost", message: "Boo." }), call("send_message", { agent: "ghost" }), say("Done.")],
  });
  await h.send("Go.");
  assert.match(resultAt(h, 1), /No agent is named ghost\. Call list_agents for the names of the agents you can reach\./);
  assert.match(resultAt(h, 2), /message/);
});

test("list_agents lists every instance of the node, running or finished, with its status", async (t) => {
  covers(t, "agent-messaging#list-all", "tool.list_agents:valid");
  const h = await harness(t, {
    features: FEATURES,
    agents: [{ tools: TOOLS }, { id: "coder" }, { id: "critic" }],
    swarm: { agents: [{ agentId: "lead", startOnLaunch: true }, { agentId: "coder", startOnLaunch: false }, { agentId: "critic", startOnLaunch: true }], subagents: SUBAGENTS },
    options: { "agent-definition": { startAgents: "all-marked" } },
    script: { lead: [launch(), call("list_agents", {}), say("Listed.")], coder: [say("Fixed.")], critic: [hang()] },
  });
  await h.send("Go.");
  const list = resultAt(h, 2);
  assert.match(list, /^lead \(you\): Lead, running, started with its swarm$/m);
  assert.match(list, /^critic-1: Critic, running, started with its swarm$/m);
  assert.match(list, /^coder-1: Coder, (finished|idle), launched by lead\n {2}task: fix the bug\n {2}last answer: Fixed\.$/m);
});

test("wait_agent returns when the named agent finishes, with its answer", async (t) => {
  covers(t, "tool.wait_agent:valid");
  const h = await harness(t, {
    features: FEATURES,
    agents: [{ tools: TOOLS }, { id: "coder" }],
    swarm: { subagents: SUBAGENTS },
    options: { subagents: { subagentResult: "background" } },
    script: { lead: [launch(), call("wait_agent", { agents: ["coder-1"] }), say("Waited."), say("Noted the notice.")], coder: [say("Slow answer.", { delayMs: 400 })] },
  });
  await h.send("Go.");
  assert.match(resultAt(h, 2), /coder-1: Coder, \w+, launched by lead[\s\S]*last answer: Slow answer\./);
});

test("wait_agent says the wait timed out while the agent still works", async (t) => {
  covers(t, "tool.wait_agent:timeout");
  const h = await harness(t, {
    features: FEATURES,
    agents: [{ tools: TOOLS }, { id: "coder" }],
    swarm: { subagents: SUBAGENTS },
    options: { subagents: { subagentResult: "background" } },
    script: { lead: [launch(), call("wait_agent", { agents: ["coder-1"], timeout_ms: 10_000 }), say("Gave up.")], coder: [hang()] },
  });
  await h.send("Go.");
  assert.match(resultAt(h, 2), /^The wait timed out\. Still working:\ncoder-1: Coder, running/);
});

test("an agent stops its own subagent's turn", async (t) => {
  covers(t, "agent-messaging#stop-own-child", "tool.interrupt_agent:valid");
  // The lead stops the coder once the coder's request is in flight.
  let h;
  h = await harness(t, {
    features: FEATURES,
    agents: [{ tools: TOOLS }, { id: "coder" }],
    swarm: { subagents: SUBAGENTS },
    options: { subagents: { subagentResult: "background" } },
    script: { lead: [launch(), call("interrupt_agent", { agent: "coder-1" }, { until: () => h.requested(1, "coder") }), say("Stopped it."), say("Noted the notice.")], coder: [hang()] },
  });
  await h.send("Go.");
  assert.match(resultAt(h, 2), /^Stopped coder-1.s current turn\./);
  const coder = sessionOf(h, "coder");
  await until(() => h.sessionEvents(coder).some((event) => event.type === "turn/end"));
  assert.equal(h.sessionEvents(coder).find((event) => event.type === "turn/end").data.reason.kind, "aborted");
});

test("without stopOthers, stopping another agent's subagent is refused; with it, allowed; a root agent never", async (t) => {
  covers(t, "agent-messaging#stop-others-refused", "tool.interrupt_agent:refused");
  const run = async (stopOthers) => {
    // The lead tries to stop the coder once the critic's coder has its request in flight.
    let h;
    h = await harness(t, {
      features: FEATURES,
      agents: [{ tools: TOOLS }, { id: "critic", tools: TOOLS }, { id: "coder" }],
      swarm: { agents: [{ agentId: "lead", startOnLaunch: true }, { agentId: "critic", startOnLaunch: true }, { agentId: "coder", startOnLaunch: false }], subagents: { ...SUBAGENTS, stopOthers } },
      options: { subagents: { subagentResult: "background" }, "agent-definition": { startAgents: "all-marked" } },
      script: {
        lead: [call("interrupt_agent", { agent: "coder-1" }, { until: () => h.requested(1, "coder") }), call("interrupt_agent", { agent: "critic-1" }), say("Tried.")],
        critic: [launch(), say("Launched.")],
        coder: [hang()],
      },
    });
    await h.send("Go.");
    return [resultAt(h, 1), resultAt(h, 2)];
  };
  const [refused, root] = await run(false);
  assert.match(refused, /This swarm does not let you stop coder-1: you may stop only the subagents you launched\./);
  assert.match(root, /critic-1 started with its swarm; no agent may stop it\./);
  const [allowed] = await run(true);
  assert.match(allowed, /^Stopped coder-1.s current turn\./);
});

test("the user's message to a subagent reaches only it, and its parent gets a notice naming it", async (t) => {
  covers(t, "agent-messaging#user-message-child", "agent-messaging.notifyParentOfUserSteer:on");
  // The coder's first answer waits until the user has steered it, so the coder is working when the message arrives.
  const steered = Promise.withResolvers();
  const h = await harness(t, {
    features: FEATURES,
    agents: [{ tools: TOOLS }, { id: "coder", tools: ["list_agents"] }],
    swarm: { subagents: SUBAGENTS },
    options: { subagents: { subagentResult: "background" }, "agent-messaging": { notifyParentOfUserSteer: true } },
    script: { lead: [launch(), call("wait_agent", { agents: ["coder-1"] }), say("Saw it.")], coder: [call("list_agents", {}, { until: () => steered.promise }), say("Red it is.")] },
  });
  const answered = h.send("Go.");
  await h.requested(1, "coder");
  assert.equal(await h.node.steer(sessionOf(h, "coder"), "Use red."), true);
  steered.resolve();
  await answered;
  await h.requested(2, "coder");
  assert.match(JSON.stringify(h.requests("coder")[1].body.messages), /Use red\./);
  const lead = h.requests().map((request) => JSON.stringify(request.body.messages)).join("\n");
  assert.match(lead, /coder-1: The user steered this subagent directly:\\n\\nUse red\./);
  assert.equal((lead.match(/The user steered this subagent directly/g) ?? []).length >= 1, true);
});

test("without the notice option, the parent hears nothing of the user's message to its subagent", async (t) => {
  covers(t, "agent-messaging.notifyParentOfUserSteer:off", "preset:deepseek");
  const steered = Promise.withResolvers();
  const h = await harness(t, {
    features: FEATURES,
    preset: "deepseek",
    agents: [{ tools: TOOLS }, { id: "coder", tools: ["list_agents"] }],
    swarm: { subagents: SUBAGENTS },
    options: { subagents: { subagentResult: "foreground", childContext: "fresh" } },
    script: { lead: [launch(), say("Done.")], coder: [call("list_agents", {}, { until: () => steered.promise }), say("Red it is.")] },
  });
  const answered = h.send("Go.");
  await h.requested(1, "coder");
  assert.equal(await h.node.steer(sessionOf(h, "coder"), "Use red."), true);
  steered.resolve();
  await answered;
  assert.match(JSON.stringify(h.requests("coder")[1].body.messages), /Use red\./);
  assert.doesNotMatch(h.requests().map((request) => JSON.stringify(request.body.messages)).join("\n"), /steered this subagent/);
});

test("the user's stop of a subagent stops only it and keeps the messages queued for it", async (t) => {
  covers(t, "agent-messaging#user-stop-keeps-inbox");
  // The coder's first answer never comes, so the user's stop ends that turn; the lead's message to the coder waits
  // until the stop is done.
  const stopped = Promise.withResolvers();
  const h = await harness(t, {
    features: FEATURES,
    agents: [{ tools: TOOLS }, { id: "coder", tools: ["list_agents"] }],
    swarm: { subagents: SUBAGENTS },
    options: { subagents: { subagentResult: "background" } },
    script: {
      lead: [launch(), call("list_agents", {}, { until: () => stopped.promise }), call("send_message", { agent: "coder-1", message: "Carry on." }), say("Done.")],
      coder: [hang(), say("Carried on.")],
    },
  });
  const answered = h.send("Go.");
  await h.requested(1, "coder");
  const coder = sessionOf(h, "coder");
  assert.equal(await h.node.steer(coder, "Use red."), true);
  assert.equal(await h.node.stop(coder), true);
  stopped.resolve();
  const answer = await answered;
  assert.equal(answer.text, "Done.");
  await h.requested(2, "coder");
  const resumed = JSON.stringify(h.requests("coder")[1].body.messages);
  assert.match(resumed, /Use red\./);
  assert.match(resumed, /Carry on\./);
});

test("with messaging off, send_message is not offered, and wait_agent only while subagents are allowed", async (t) => {
  covers(t, "agent-messaging#messaging-off");
  const offered = async (enabled) => {
    const h = await harness(t, {
      features: FEATURES,
      agents: [{ tools: ["send_message", "wait_agent", "list_agents"] }, { id: "coder" }],
      swarm: { messaging: false, subagents: { ...SUBAGENTS, enabled } },
      script: [say("Ok.")],
    });
    await h.send("Go.");
    return toolNames(h.requests()[0]).sort();
  };
  assert.deepEqual(await offered(false), ["list_agents"]);
  assert.deepEqual(await offered(true), ["list_agents", "wait_agent"]);
});
