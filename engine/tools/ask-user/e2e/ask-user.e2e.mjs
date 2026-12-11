// The ask-user family through the public API: a question reaches the client as an interaction and its answer
// reaches the model in Kilo Code's words; a client that cannot answer questions is not offered the tool, and a note
// says why; a subagent's question is refused; a question nobody can answer fails with a sentence; and past the
// time-out the question is withdrawn.
import assert from "node:assert/strict";
import { call, covers, harness, say, test, toolNames, toolResults } from "../../../testing/index.mjs";

/** The features this file's harnesses mount: an end-to-end test runs exactly the features it names. */
const FEATURES = ["agent-definition", "subagents", "agent-messaging", "user-questions"];

const QUESTION = { questions: [{ id: "colour", question: "Which colour should the button be?", header: "Colour", options: [{ label: "Blue", description: "Calm." }, { label: "Red", description: "Loud." }] }] };

test("a question reaches the client, and the client's answer reaches the model in Kilo Code's words", async (t) => {
  covers(t, "tool.ask_user_question:valid", "user-questions#answer-reaches-model", "user-questions.askUser:on");
  const h = await harness(t, {
    features: FEATURES,
    agents: [{ tools: ["ask_user_question"] }],
    client: { questions: true },
    answer: (request) => ({ answers: [{ id: request.questions[0].id, selected: ["Blue"] }] }),
    script: [call("ask_user_question", QUESTION), say("Blue it is.")],
  });
  const answer = await h.send("Ask me about the colour.");
  assert.equal(answer.text, "Blue it is.");
  const interactions = h.eventsOf("interaction");
  assert.equal(interactions.length, 1);
  assert.equal(interactions[0].kind, "question");
  assert.equal(interactions[0].session, h.node.session);
  assert.equal(interactions[0].questions[0].question, "Which colour should the button be?");
  assert.deepEqual(h.eventsOf("interaction-closed").map((event) => event.outcome), ["answered"]);
  const result = toolResults(h.requests()[1]).at(-1).text;
  assert.equal(result, 'User has answered your questions: "Which colour should the button be?"="Blue". You can now continue with the user\'s answers in mind.');
  assert.equal(h.node.status, "idle");
});

test("without a client that answers questions, the tool is not offered and a note says so", async (t) => {
  covers(t, "tool.ask_user_question:unavailable", "user-questions#unattended-absent");
  const h = await harness(t, { features: FEATURES, agents: [{ tools: ["ask_user_question"] }], script: [say("I will not ask.")] });
  const note = "The tool ask_user_question is not offered to Lead: it needs a client that answers questions, and this node's client does not.";
  assert.deepEqual(h.node.notes, [note]);
  await h.send("Ask me something.");
  assert.deepEqual(toolNames(h.requests()[0]), []);
  assert.ok(h.eventsOf("notice").some((event) => event.text === note));
});

test("a subagent's question is refused as DELEGATED_CALLER, and no interaction reaches the client", async (t) => {
  covers(t, "tool.ask_user_question:boundary", "user-questions#subagent-refused");
  const h = await harness(t, {
    features: FEATURES,
    agents: [{ tools: ["subagent"] }, { id: "coder", tools: ["ask_user_question"] }],
    swarm: { subagents: { enabled: true, agentIds: ["coder"], parallel: 1, serial: 4, stopOthers: false } },
    options: { subagents: { childDeniedTools: [] } },
    client: { questions: true },
    answer: () => ({ answers: [] }),
    script: { lead: [call("subagent", { description: "ask", prompt: "Ask the user the colour.", agent: "coder" }), say("Done.")], coder: [call("ask_user_question", QUESTION), say("I could not ask.")] },
  });
  await h.send("Have the coder ask.");
  assert.deepEqual(toolNames(h.requests("coder")[0]), ["ask_user_question"]);
  const refused = toolResults(h.requests("coder")[1]).at(-1).text;
  assert.match(refused, /human interaction is unavailable while the calling agent is owned by another live agent/);
  assert.equal(h.eventsOf("interaction").length, 0);
});

test("a question nobody can answer fails with a sentence telling the model to continue without asking", async (t) => {
  covers(t, "tool.ask_user_question:failure", "user-questions#no-answerer");
  // The critic starts as a root agent of its own, which the node's client does not follow, so nobody answers it.
  const h = await harness(t, {
    features: FEATURES,
    agents: [{}, { id: "critic", tools: ["ask_user_question"] }],
    swarm: { agents: [{ agentId: "lead", startOnLaunch: true }, { agentId: "critic", startOnLaunch: true }] },
    options: { "agent-definition": { startAgents: "all-marked" } },
    client: { questions: true },
    answer: () => ({ answers: [] }),
    script: { lead: [say("Started.")], critic: [call("ask_user_question", QUESTION), say("I chose blue.")] },
  });
  await h.send("Start.");
  await h.requested(2, "critic");
  const result = toolResults(h.requests("critic")[1]).at(-1).text;
  assert.match(result, /Nobody can answer questions in this run, so the question was not asked\. Continue without asking/);
  assert.equal(h.eventsOf("interaction").length, 0);
});

test("past the time-out the question is withdrawn from the client, and the model reads that no answer came", async (t) => {
  covers(t, "tool.ask_user_question:limits", "user-questions#timeout", "user-questions.askUserTimeoutSeconds:min");
  const h = await harness(t, {
    features: FEATURES,
    agents: [{ tools: ["ask_user_question"] }],
    options: { "user-questions": { askUserTimeoutSeconds: 10 } },
    client: { questions: true },
    answer: () => undefined,
    script: [call("ask_user_question", QUESTION), say("I chose blue.")],
  });
  const started = Date.now();
  const answer = await h.send("Ask me about the colour.");
  assert.ok(Date.now() - started >= 9_500, "the agent waited the time-out");
  assert.equal(answer.text, "I chose blue.");
  assert.deepEqual(h.eventsOf("interaction-closed").map((event) => event.outcome), ["cancelled"]);
  assert.equal(toolResults(h.requests()[1]).at(-1).text, "The user did not answer within 10 seconds, and the question was withdrawn. Continue without the answer: choose a sensible default and say which you chose. Do not treat the silence as permission.");
});
