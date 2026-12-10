// The ask-user family through the public API: a question reaches the client as an interaction and its answer
// reaches the model; a client that cannot answer questions is not offered the tool, and a note says why.
import assert from "node:assert/strict";
import { call, covers, harness, say, test, toolNames, toolResults } from "../../../testing/index.mjs";

const QUESTION = { questions: [{ id: "colour", question: "Which colour should the button be?", header: "Colour", options: [{ label: "Blue", description: "Calm." }, { label: "Red", description: "Loud." }] }] };

test("a question reaches the client, and the client's answer reaches the model", async (t) => {
  covers(t, "tool.ask_user_question:valid");
  const h = await harness(t, {
    agents: [{ tools: ["ask_user_question"] }],
    client: { questions: true },
    answer: (request) => ({ answers: [{ id: request.questions[0].id, selected: ["Blue"] }] }),
    script: [call("ask_user_question", QUESTION), say("Blue it is.")],
  });
  const answer = await h.send("Ask me about the colour.");
  assert.equal(answer.text, "Blue it is.");
  const [interaction] = h.eventsOf("interaction");
  assert.equal(interaction.kind, "question");
  assert.equal(interaction.session, h.node.session);
  assert.equal(interaction.questions[0].question, "Which colour should the button be?");
  assert.deepEqual(h.eventsOf("interaction-closed").map((event) => event.outcome), ["answered"]);
  const result = toolResults(h.requests()[1]).at(-1).text;
  assert.match(result, /Blue/);
  assert.equal(h.node.status, "idle");
});

test("without a client that answers questions, the tool is not offered and a note says so", async (t) => {
  covers(t, "tool.ask_user_question:unavailable");
  const h = await harness(t, { agents: [{ tools: ["ask_user_question"] }], script: [say("I will not ask.")] });
  const note = "The tool ask_user_question is not offered to Lead: it needs a client that answers questions, and this node's client does not.";
  assert.deepEqual(h.node.notes, [note]);
  await h.send("Ask me something.");
  assert.deepEqual(toolNames(h.requests()[0]), []);
  assert.ok(h.eventsOf("notice").some((event) => event.text === note));
});
