// The agents family on a live small model: asked in plain words, the model launches subagents, forks itself,
// lists the models it may give a subagent, messages, waits for, lists, and stops agents, and switches its own
// model and effort. Runs with LITTLEWHALE_E2E=live or all, and is skipped without an OpenRouter key.
import assert from "node:assert/strict";
import { covers, LIVE_MODELS, liveHarness, liveTest } from "../../../testing/index.mjs";

/** The features this file's harnesses mount: an end-to-end test runs exactly the features it names. */
const FEATURES = ["agent-definition", "subagents", "agent-messaging"];

const SUBAGENTS = { enabled: true, agentIds: ["coder"], parallel: 2, serial: 6, stopOthers: false };
const CODER = { id: "coder", prompt: "You are a careful assistant. Answer the task you are given in one short sentence.", toolDescription: "Answers small questions and does small calculations." };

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

liveTest("a live small model hands a calculation to a subagent and reports its answer", async (t, live) => {
  covers(t, "tool.subagent:live");
  const h = await liveHarness(t, { features: FEATURES, agents: [{ tools: ["subagent"], prompt: "You lead a team. Delegate when asked." }, CODER], swarm: { subagents: SUBAGENTS } }, live);
  const answer = await h.send("Use the subagent tool to launch the coder agent with the task: what is 17 times 3? Then tell me its answer.");
  assert.equal(answer.error, false, answer.text);
  assert.ok(calledTools(h).includes("subagent"), calledTools(h).join(", "));
  assert.match(resultsOf(h, "subagent").join("\n"), /state="completed"/);
  assert.match(answer.text, /51/);
});

liveTest("a live small model forks itself for a side task", async (t, live) => {
  covers(t, "tool.subagent_fork:live");
  const h = await liveHarness(t, { features: FEATURES, agents: [{ tools: ["subagent", "subagent_fork"] }, CODER], swarm: { subagents: SUBAGENTS }, options: { subagents: { childContext: "model-chooses" } } }, live);
  const answer = await h.send("My favourite colour is teal. Call the subagent_fork tool once, asking the copy to state my favourite colour. Then tell me what it said.");
  assert.equal(answer.error, false, answer.text);
  assert.ok(calledTools(h).includes("subagent_fork"), calledTools(h).join(", "));
  assert.match(answer.text, /teal/i);
});

liveTest("a live small model lists the models it may give a subagent", async (t, live) => {
  covers(t, "tool.list_subagent_models:live");
  const h = await liveHarness(t, { features: FEATURES, agents: [{ tools: ["subagent", "list_subagent_models"] }, CODER], swarm: { subagents: SUBAGENTS }, options: { subagents: { childModelChoice: "caller-may-pick" } } }, live);
  const answer = await h.send("Call list_subagent_models and tell me the ids it lists.");
  assert.equal(answer.error, false, answer.text);
  assert.ok(calledTools(h).includes("list_subagent_models"), calledTools(h).join(", "));
  assert.ok(answer.text.includes(LIVE_MODELS.primary.split("/").pop()), answer.text);
});

liveTest("a live small subagent answers through structured_output when launched with an output schema", async (t, live) => {
  covers(t, "tool.structured_output:live");
  const h = await liveHarness(t, { features: FEATURES, agents: [{ tools: ["subagent"] }, { ...CODER, tools: ["structured_output"] }], swarm: { subagents: SUBAGENTS } }, live);
  const answer = await h.send(
    'Call the subagent tool with agent "coder", description "multiply", prompt "What is 6 times 7?", and output_schema {"type":"object","properties":{"answer":{"type":"number"}},"required":["answer"],"additionalProperties":false}. Then tell me the answer.',
  );
  assert.equal(answer.error, false, answer.text);
  assert.ok(calledTools(h).includes("structured_output"), calledTools(h).join(", "));
  assert.match(resultsOf(h, "subagent").join("\n"), /"answer":\s*42/);
});

liveTest("a live small model launches a subagent in the background, lists the agents, messages it, and waits for it", async (t, live) => {
  covers(t, "tool.list_agents:live", "tool.send_message:live", "tool.wait_agent:live");
  const h = await liveHarness(
    t,
    { features: FEATURES, agents: [{ tools: ["subagent", "list_agents", "send_message", "wait_agent"] }, CODER], swarm: { subagents: SUBAGENTS }, options: { subagents: { subagentResult: "background" } } },
    live,
  );
  const answer = await h.send(
    'Do these steps in order. 1. Call subagent with agent "coder", name "calc", description "add", prompt "What is 20 plus 22?". 2. Call list_agents. 3. Call send_message to agent "calc" with the message "Answer with digits only.". 4. Call wait_agent for agent "calc". 5. Tell me its answer.',
  );
  assert.equal(answer.error, false, answer.text);
  const calls = calledTools(h);
  for (const tool of ["list_agents", "send_message", "wait_agent"]) assert.ok(calls.includes(tool), calls.join(", "));
});

liveTest("a live small model stops a subagent it launched", async (t, live) => {
  covers(t, "tool.interrupt_agent:live");
  const h = await liveHarness(
    t,
    {
      features: FEATURES,
      agents: [{ tools: ["subagent", "interrupt_agent"] }, { ...CODER, prompt: "You write very long essays of at least 2000 words." }],
      swarm: { subagents: SUBAGENTS },
      options: { subagents: { subagentResult: "background" } },
    },
    live,
  );
  const answer = await h.send('Call subagent with agent "coder", name "essay", description "essay", prompt "Write a 3000-word essay on whales.". Right after, call interrupt_agent for agent "essay". Then say done.');
  assert.equal(answer.error, false, answer.text);
  assert.ok(calledTools(h).includes("interrupt_agent"), calledTools(h).join(", "));
  assert.match(resultsOf(h, "interrupt_agent").join("\n"), /Stopped essay|essay is not working/);
});

liveTest("a live small model switches to its other model and sets its reasoning effort", async (t, live) => {
  covers(t, "tool.set_model:live", "tool.set_reasoning_effort:live", "tool.set_reasoning_effort:valid");
  const models = [{ providerId: "openrouter", modelId: LIVE_MODELS.primary }, { providerId: "openrouter", modelId: LIVE_MODELS.second }];
  const h = await liveHarness(t, { features: FEATURES, agents: [{ tools: ["set_model", "set_reasoning_effort"], models }] }, live);
  const answer = await h.send(`Call set_model with model "${LIVE_MODELS.second}". Then call set_reasoning_effort with one of the levels its description lists. Then say done.`);
  assert.equal(answer.error, false, answer.text);
  assert.match(resultsOf(h, "set_model").join("\n"), /From your next step you run on/);
  assert.match(resultsOf(h, "set_reasoning_effort").join("\n"), /From your next step your reasoning effort is/);
});
