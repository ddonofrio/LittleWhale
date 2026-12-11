// The ask-user family on a live small model: asked to check with the user, the model asks a question, and the
// client's answer reaches it. Runs with LITTLEWHALE_E2E=live or all, and is skipped without an OpenRouter key.
import assert from "node:assert/strict";
import { covers, liveHarness, liveTest } from "../../../testing/index.mjs";

liveTest("a live small model asks the user a question and uses the answer", async (t, live) => {
  covers(t, "tool.ask_user_question:live");
  const h = await liveHarness(
    t,
    {
      agents: [{ tools: ["ask_user_question"], prompt: "You help with small choices. When the user asks you to check with them, use ask_user_question." }],
      client: { questions: true },
      answer: (request) => (request.kind === "question" ? { answers: request.questions.map((question) => ({ id: question.id, selected: [], custom: "purple" })) } : undefined),
    },
    live,
  );
  const answer = await h.send("Ask me with ask_user_question which colour I want for the button, then tell me the colour I chose.");
  assert.equal(answer.error, false, answer.text);
  assert.equal(h.eventsOf("interaction").filter((event) => event.kind === "question").length >= 1, true);
  assert.match(answer.text, /purple/i);
});
