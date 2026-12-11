import assert from "node:assert/strict";
import { test } from "node:test";
import { problemsOfFamily } from "../../definition/options.mjs";
import family, { PLUGIN } from "./family.mjs";
import { DESCRIPTION, serviceQuestions } from "./plugin.mjs";

const lead = { id: "lead", name: "Lead" };

test("the ask-user family is a sound declaration that needs a client answering questions", () => {
  assert.deepEqual(problemsOfFamily(family), []);
  assert.deepEqual(family.tools[0].needs, { client: "questions" });
});

test("compile mounts the family's plugin with the agent's time-out and dismissal setting", () => {
  const options = { "user-questions": { askUser: true, askUserTimeoutSeconds: 30, dismissEndsTurn: true } };
  assert.deepEqual(family.compile({ definition: {}, agent: lead, tools: ["ask_user_question"], options }), {
    preset: [{ id: "littlewhale-ask-user", name: PLUGIN, config: { timeoutSeconds: 30, dismissEndsTurn: true } }],
    surface: { ask_user_question: { from: "ask_user_question" } },
  });
});

test("compile without the user-questions feature's options offers the tool with its defaults", () => {
  const expected = {
    preset: [{ id: "littlewhale-ask-user", name: PLUGIN, config: { timeoutSeconds: null, dismissEndsTurn: false } }],
    surface: { ask_user_question: { from: "ask_user_question" } },
  };
  assert.deepEqual(family.compile({ definition: {}, agent: lead, tools: ["ask_user_question"], options: {} }), expected);
  assert.deepEqual(family.compile({ definition: {}, agent: lead, tools: ["ask_user_question"] }), expected);
});

test("compile leaves the tool out with a note when askUser is off for the agent", () => {
  const definition = { agentOptions: { lead: { "user-questions": { askUser: false } } } };
  assert.deepEqual(family.compile({ definition, agent: lead, tools: ["ask_user_question"], options: { "user-questions": { askUser: true } } }), {
    notes: ["The tool ask_user_question is not offered to Lead: the harness does not let it ask the user (askUser is off)."],
  });
});

test("the questions reach DeepSeek Harness's service as its own tool sends them", () => {
  assert.deepEqual(serviceQuestions([{ id: "a", question: "Q?", multi_select: true, options: [{ label: "Yes" }] }, { id: "b", question: "R?", header: "H" }]), [
    { id: "a", question: "Q?", options: [{ label: "Yes" }], multiSelect: true },
    { id: "b", question: "R?", header: "H" },
  ]);
  assert.match(DESCRIPTION, /^Ask the user a concise question/);
});
