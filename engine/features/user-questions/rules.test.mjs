import assert from "node:assert/strict";
import { test } from "node:test";
import { problemsOfFeature } from "../../definition/options.mjs";
import feature from "./feature.mjs";
import { answerText, askRefusal, DISMISSED_TEXT, questionOptions, timeoutText } from "./rules.mjs";

const QUESTIONS = [{ id: "colour", question: "Which colour?" }, { id: "size", question: "Which sizes?" }, { id: "name", question: "What name?" }];

test("an answer reads in Kilo Code's words: each question with its choices, typed text, or Unanswered", () => {
  const answers = [{ id: "colour", selected: ["Blue"] }, { id: "size", selected: ["S", "M"], custom: "XL too" }, { id: "name", selected: [] }];
  assert.equal(
    answerText(QUESTIONS, answers),
    'User has answered your questions: "Which colour?"="Blue", "Which sizes?"="S, M, XL too", "What name?"="Unanswered". You can now continue with the user\'s answers in mind.',
  );
});

test("a dismissal and a time-out read as sentences the model can act on", () => {
  assert.equal(DISMISSED_TEXT, "User dismissed the question.");
  assert.equal(timeoutText(30), "The user did not answer within 30 seconds, and the question was withdrawn. Continue without the answer: choose a sensible default and say which you chose. Do not treat the silence as permission.");
});

test("an agent's options are the harness's with its own over them", () => {
  const definition = { agentOptions: { helper: { "user-questions": { askUser: false } } } };
  const options = { "user-questions": { askUser: true, askUserTimeoutSeconds: 60, dismissEndsTurn: true } };
  assert.deepEqual(questionOptions(definition, { id: "lead" }, options), { askUser: true, askUserTimeoutSeconds: 60, dismissEndsTurn: true });
  assert.equal(questionOptions(definition, { id: "helper" }, options).askUser, false);
  assert.equal(askRefusal({ askUser: false }), "the harness does not let it ask the user (askUser is off)");
  assert.equal(askRefusal({ askUser: true }), null);
});

test("the user-questions feature is a sound declaration whose presets reproduce each project", () => {
  assert.deepEqual(problemsOfFeature(feature), []);
  const presets = Object.fromEntries(feature.options.map((option) => [option.id, option.presets]));
  assert.deepEqual(presets.askUser, { littlewhale: true, deepseek: true, kilo: true, unsloth: false });
  assert.deepEqual(presets.dismissEndsTurn, { littlewhale: false, deepseek: false, kilo: true, unsloth: false });
  assert.deepEqual(presets.askUserTimeoutSeconds, { littlewhale: null, deepseek: null, kilo: null, unsloth: null });
  assert.deepEqual(feature.compile(), {});
});
