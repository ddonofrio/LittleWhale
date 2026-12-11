// The agent-definition feature through the public API: a root agent's persona and tools, the agents that start
// with their swarm (under each value of startAgents, in one swarm and in two), each agent mode, and continuing a
// session on the preset and the model its log records.
import assert from "node:assert/strict";
import { call, covers, harness, lastUserText, say, systemText, test, toolNames, toolResults } from "../../../testing/index.mjs";

/** The features this file's harnesses mount: an end-to-end test runs exactly the features it names. */
const FEATURES = ["agent-definition", "subagents", "agent-messaging"];

const SUBAGENTS = { enabled: true, agentIds: ["coder"], parallel: 1, serial: 4, stopOthers: false };

/** Wait a moment, for an agent that must not start to have had its chance. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 300));

test("a root agent's first request carries its prompt as the system message and offers only its tools", async (t) => {
  covers(t, "agent-definition#root-persona-and-tools", "agent-definition.agentMode:all");
  const h = await harness(t, { features: FEATURES, agents: [{ prompt: "You are the whale keeper.", tools: ["read", "list_agents"] }], script: [say("Hi.")] });
  await h.send("Hello.");
  const [first] = h.requests();
  assert.match(systemText(first), /You are the whale keeper\./);
  assert.deepEqual(toolNames(first).sort(), ["list_agents", "read"]);
});

test("under first, only the lead starts, though another agent is marked to run when the swarm starts", async (t) => {
  covers(t, "agent-definition.startAgents:first", "preset:deepseek");
  const h = await harness(t, {
    features: FEATURES,
    preset: "deepseek",
    agents: [{}, { id: "critic" }],
    swarm: { agents: [{ agentId: "lead", startOnLaunch: true }, { agentId: "critic", startOnLaunch: true }] },
    script: { lead: [say("Lead here.")], critic: [say("Critic here.")] },
  });
  await h.send("Start.");
  await settle();
  assert.equal(h.requests("critic").length, 0);
});

test("under all-marked, every marked agent of the swarm starts as its own root agent with the lead's first message", async (t) => {
  covers(t, "agent-definition#marked-agents-start", "agent-definition.startAgents:all-marked", "preset:littlewhale");
  const h = await harness(t, {
    features: FEATURES,
    preset: "littlewhale",
    agents: [{}, { id: "critic", prompt: "You are the critic." }, { id: "idle" }],
    swarm: { agents: [{ agentId: "lead", startOnLaunch: true }, { agentId: "critic", startOnLaunch: true }, { agentId: "idle", startOnLaunch: false }] },
    script: { lead: [say("Lead here.")], critic: [say("Critic here.")] },
  });
  await h.send("Review the plan.");
  await h.requested(1, "critic");
  const [first] = h.requests("critic");
  assert.match(systemText(first), /You are the critic\./);
  assert.doesNotMatch(systemText(first), /You are lead\./);
  const users = first.body.messages.filter((message) => message.role === "user").map((message) => JSON.stringify(message.content));
  assert.equal(users.filter((text) => text.includes("Review the plan.")).length, 1);
  await settle();
  assert.equal(h.requests("idle").length, 0);
  const agents = await h.node.agents();
  const critic = agents.find((agent) => agent.agentId === "critic");
  assert.ok(critic && critic.session !== h.node.session && critic.parent == null, JSON.stringify(agents));
});

test("a harness of two swarms starts the marked agents of both", async (t) => {
  covers(t, "agent-definition#all-swarms-start");
  const h = await harness(t, {
    features: FEATURES,
    agents: [{}, { id: "scout" }],
    swarms: [
      { id: "home", name: "Home", agents: [{ agentId: "lead", startOnLaunch: true }] },
      { id: "away", name: "Away", agents: [{ agentId: "scout", startOnLaunch: true }] },
    ],
    script: { lead: [say("Lead here.")], scout: [say("Scout here.")] },
  });
  await h.send("Go.");
  await h.requested(1, "scout");
  assert.match(JSON.stringify(h.requests("scout")[0].body.messages), /"Go\."/);
});

test("an agent whose mode is subagent does not start with its swarm, even when marked", async (t) => {
  covers(t, "agent-definition#subagent-mode-never-root", "agent-definition.agentMode:subagent", "agent-definition.agentMode:per-agent");
  const h = await harness(t, {
    features: FEATURES,
    agents: [{}, { id: "helper" }],
    swarm: { agents: [{ agentId: "lead", startOnLaunch: true }, { agentId: "helper", startOnLaunch: true }] },
    options: { "agent-definition": { startAgents: "all-marked" } },
    agentOptions: { helper: { "agent-definition": { agentMode: "subagent" } } },
    script: { lead: [say("Lead here.")], helper: [say("Helper here.")] },
  });
  await h.send("Go.");
  await settle();
  assert.equal(h.requests("helper").length, 0);
});

test("an agent whose mode is primary is not offered by the launch tool, and launching it is refused", async (t) => {
  covers(t, "agent-definition#primary-mode-not-launchable", "agent-definition.agentMode:primary");
  const h = await harness(t, {
    features: FEATURES,
    agents: [{ tools: ["subagent"] }, { id: "coder" }, { id: "boss" }],
    swarm: { subagents: { ...SUBAGENTS, agentIds: ["coder", "boss"] } },
    agentOptions: { boss: { "agent-definition": { agentMode: "primary" } } },
    script: { lead: [call("subagent", { description: "boss it", prompt: "Lead.", agent: "boss" }), say("Done.")], boss: [say("Never.")] },
  });
  await h.send("Go.");
  const [first, second] = h.requests();
  const tool = first.body.tools.find((item) => item.function.name === "subagent");
  assert.match(tool.function.description, /- coder: Coder/);
  assert.doesNotMatch(tool.function.description, /- boss:/);
  assert.match(toolResults(second).at(-1).text, /This swarm does not let that agent be launched as a subagent\./);
  assert.equal(h.requests("boss").length, 0);
});

test("a continued session runs the agent its log records, even when the definition's lead changed", async (t) => {
  covers(t, "agent-definition#resume-keeps-preset");
  const h = await harness(t, { features: FEATURES, agents: [{ prompt: "You are the first lead." }, { id: "second", prompt: "You are the second lead." }], script: { lead: [say("One."), say("Two.")] } });
  await h.send("Hello.");
  const session = h.node.session;
  await h.node.close();
  // The same engine opens the session with a definition whose lead is another agent.
  const swapped = { ...h.definition, swarms: [{ ...h.definition.swarms[0], agents: [{ agentId: "second", startOnLaunch: true }, { agentId: "lead", startOnLaunch: false }] }] };
  const again = await h.engine.open({ ...h.request({ definition: swapped }), session });
  t.after(() => again.close());
  const answer = await again.send({ text: "Again." });
  assert.equal(answer.text, "Two.");
  assert.match(systemText(h.requests().at(-1)), /You are the first lead\./);
});

test("a model the lead chose with set_model is still its model after its session is continued", async (t) => {
  covers(t, "agent-definition#resume-keeps-model", "tool.set_model:valid");
  const h = await harness(t, {
    features: FEATURES,
    agents: [{ tools: ["set_model"], models: [{ providerId: "scripted", modelId: "lead" }, { providerId: "scripted", modelId: "big" }] }, { id: "big" }],
    script: { lead: [call("set_model", { model: "big" })], big: [say("Big now."), say("Still big.")] },
  });
  const first = await h.send("Switch.");
  assert.equal(first.text, "Big now.");
  assert.match(toolResults(h.requests("big")[0]).at(-1).text, /^From your next step you run on big \(/);
  const session = h.node.session;
  await h.node.close();
  const again = await h.open({ session });
  const answer = await again.send({ text: "Which model?" });
  assert.equal(answer.text, "Still big.");
  assert.equal(h.requests("lead").length, 1);
  assert.equal(lastUserText(h.requests("big").at(-1)), "Which model?");
});
