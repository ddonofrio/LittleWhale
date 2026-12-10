// The user-questions feature's options through the public API: askUser off (for the harness and for one agent),
// time-outs inside the range, at its largest, and without a limit, and a dismissal that ends the turn or lets the
// model continue.
import assert from "node:assert/strict";
import { call, covers, harness, say, test, toolNames, toolResults } from "../../../testing/index.mjs";

/** The features this file's harnesses mount: an end-to-end test runs exactly the features it names. */
const FEATURES = ["user-questions"];

const QUESTION = { questions: [{ id: "colour", question: "Which colour?", options: [{ label: "Blue" }, { label: "Red" }] }] };

/** An answer to the colour question, after a pause. */
const later = (ms) => async (request) => {
  await new Promise((resolve) => setTimeout(resolve, ms));
  return { answers: [{ id: request.questions[0].id, selected: ["Red"] }] };
};

test("with askUser off, the tool is not offered and a note says why", async (t) => {
  covers(t, "user-questions.askUser:off", "preset:unsloth");
  const h = await harness(t, { features: FEATURES, preset: "unsloth", agents: [{ tools: ["ask_user_question"] }], client: { questions: true }, script: [say("I will decide myself.")] });
  await h.send("Pick a colour.");
  assert.deepEqual(toolNames(h.requests()[0]), []);
  assert.deepEqual(h.node.notes, ["The tool ask_user_question is not offered to Lead: the harness does not let it ask the user (askUser is off)."]);
});

test("askUser may differ per agent: the lead asks, the critic is not offered the tool", async (t) => {
  covers(t, "user-questions.askUser:per-agent");
  const h = await harness(t, {
    features: FEATURES,
    agents: [{ tools: ["ask_user_question"] }, { id: "critic", tools: ["ask_user_question"] }],
    agentOptions: { critic: { "user-questions": { askUser: false } } },
    client: { questions: true },
    script: [say("Ready.")],
  });
  await h.send("Hello.");
  assert.deepEqual(toolNames(h.requests()[0]), ["ask_user_question"]);
  assert.deepEqual(h.node.notes, ["The tool ask_user_question is not offered to Critic: the harness does not let it ask the user (askUser is off)."]);
});

test("an answer that comes inside a time-out within the range reaches the model", async (t) => {
  covers(t, "user-questions.askUserTimeoutSeconds:typical");
  const h = await harness(t, {
    features: FEATURES,
    agents: [{ tools: ["ask_user_question"] }],
    options: { "user-questions": { askUserTimeoutSeconds: 11 } },
    client: { questions: true },
    answer: later(200),
    script: [call("ask_user_question", QUESTION), say("Red.")],
  });
  await h.send("Pick a colour.");
  assert.match(toolResults(h.requests()[1]).at(-1).text, /"Which colour\?"="Red"/);
});

test("without an answer inside a time-out within the range, the question is withdrawn", async (t) => {
  covers(t, "user-questions.askUserTimeoutSeconds:typical");
  const h = await harness(t, {
    features: FEATURES,
    agents: [{ tools: ["ask_user_question"] }],
    options: { "user-questions": { askUserTimeoutSeconds: 11 } },
    client: { questions: true },
    answer: () => undefined,
    script: [call("ask_user_question", QUESTION), say("Blue by default.")],
  });
  await h.send("Pick a colour.");
  assert.match(toolResults(h.requests()[1]).at(-1).text, /^The user did not answer within 11 seconds/);
  assert.deepEqual(h.eventsOf("interaction-closed").map((event) => event.outcome), ["cancelled"]);
});

test("the largest time-out is accepted, and an answer within it reaches the model", async (t) => {
  covers(t, "user-questions.askUserTimeoutSeconds:max");
  const h = await harness(t, {
    features: FEATURES,
    agents: [{ tools: ["ask_user_question"] }],
    options: { "user-questions": { askUserTimeoutSeconds: 86_400 } },
    client: { questions: true },
    answer: later(50),
    script: [call("ask_user_question", QUESTION), say("Red.")],
  });
  const answer = await h.send("Pick a colour.");
  assert.equal(answer.text, "Red.");
  assert.match(toolResults(h.requests()[1]).at(-1).text, /"Which colour\?"="Red"/);
});

test("without a time-out, the agent waits for a slow answer", async (t) => {
  covers(t, "user-questions.askUserTimeoutSeconds:unlimited", "preset:littlewhale");
  const h = await harness(t, {
    features: FEATURES,
    preset: "littlewhale",
    agents: [{ tools: ["ask_user_question"] }],
    client: { questions: true },
    answer: later(1_500),
    script: [call("ask_user_question", QUESTION), say("Red.")],
  });
  await h.send("Pick a colour.");
  assert.match(toolResults(h.requests()[1]).at(-1).text, /"Which colour\?"="Red"/);
  assert.deepEqual(h.eventsOf("interaction-closed").map((event) => event.outcome), ["answered"]);
});

test("with dismissEndsTurn on, a dismissed question ends the turn after its tool result", async (t) => {
  covers(t, "user-questions#dismiss-ends-turn", "user-questions.dismissEndsTurn:on", "preset:kilo");
  const h = await harness(t, {
    features: FEATURES,
    preset: "kilo",
    agents: [{ tools: ["ask_user_question"] }],
    client: { questions: true },
    answer: () => ({ cancelled: true }),
    script: [call("ask_user_question", QUESTION), say("Unreached.")],
  });
  const answer = await h.send("Pick a colour.");
  assert.equal(answer.error, false);
  assert.equal(h.requests().length, 1);
  assert.deepEqual(h.eventsOf("interaction-closed").map((event) => event.outcome), ["cancelled"]);
  const result = h.lastToolResult();
  assert.equal(result.text, "User dismissed the question.");
  assert.equal(result.error, false);
});

test("with dismissEndsTurn off, the model reads that the user dismissed the question and continues", async (t) => {
  covers(t, "user-questions#dismiss-continues", "user-questions.dismissEndsTurn:off", "preset:deepseek");
  const h = await harness(t, {
    features: FEATURES,
    preset: "deepseek",
    agents: [{ tools: ["ask_user_question"] }],
    client: { questions: true },
    answer: () => ({ cancelled: true }),
    script: [call("ask_user_question", QUESTION), say("I will use blue.")],
  });
  const answer = await h.send("Pick a colour.");
  assert.equal(answer.text, "I will use blue.");
  assert.equal(toolResults(h.requests()[1]).at(-1).text, "User dismissed the question.");
});
