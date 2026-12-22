// The output-cut-recovery feature through the public API, on the scripted model: a cut thought retried with
// thinking off, a cut answer continued by prefill or by a message, the cases left cut and what the client is told,
// and continuations that stay inside their step.
import assert from "node:assert/strict";
import { call, covers, harness, say, test } from "../../../testing/index.mjs";
import { ACT_NOW_TEXT, capSpentText, CONTINUE_TEXT, OUTPUT_LENGTH_WARNING, REASONING_LENGTH_WARNING, thinkingExhaustedText } from "../rules.mjs";

/** The features this file's harnesses mount: an end-to-end test runs exactly the features it names. */
const FEATURES = ["output-cut-recovery"];

/** A lead with the feature's options over two message continuations, answering with `script`. */
function cut(t, { options = {}, script, contextWindow = 32000, features = FEATURES, more = {} }) {
  return harness(t, {
    features,
    agents: [{ models: [{ providerId: "scripted", modelId: "lead", contextWindow, maxOutput: 4096 }] }],
    options: { "output-cut-recovery": { lengthContinuations: 2, answerContinuation: "message", ...options }, ...more.options },
    script,
    ...(more.spec ?? {}),
  });
}

/** The text of a message as the wire carries it: a string, or a list of parts. */
const textOf = (message) => (typeof message?.content === "string" ? message.content : (message?.content ?? []).map((part) => part.text ?? "").join(""));
const records = (h) => h.sessionEvents().filter((event) => event.type === "plugin:littlewhale/output-cut-recovery").map((event) => event.data);
const notices = (h) => h.eventsOf("notice").filter((event) => event.feature === "output-cut-recovery").map((event) => event.text);
const steps = (h) => h.sessionEvents().filter((event) => event.type === "step/start").length;
/** A varied text of about `count` words, which no echo check takes for a loop. */
const varied = (count) => Array.from({ length: count }, (_, index) => `w${index * 7919 % 10007}`).join(" ");

test("a thought cut before any answer is retried with thinking off from where it had got to, then acted on", async (t) => {
  covers(t, "output-cut-recovery#thought-retried", "output-cut-recovery.lengthContinuations:typical");
  const thought = `${"Considering the first option carefully. ".repeat(10)}${"z".repeat(700)}`;
  const h = await cut(t, { script: [say("", { reasoning: thought, finish: "length" }), say("The answer.")] });
  const answer = await h.send("Think hard, then answer.");
  assert.deepEqual([answer.reason, answer.text], ["completed", "The answer."]);
  const retry = h.requests()[1].body;
  assert.equal(retry.chat_template_kwargs?.enable_thinking, false);
  const [progress, act] = retry.messages.slice(-2);
  assert.equal(progress.role, "assistant");
  assert.equal(textOf(progress), `Where I had got to:\n${"z".repeat(600)}`);
  assert.deepEqual([act.role, textOf(act)], ["user", ACT_NOW_TEXT]);
  assert.equal(steps(h), 1);
  assert.deepEqual(records(h).map((record) => [record.kind, record.what]), [["continued", "thought"]]);
  // The step's reply holds the thought and the answer.
  const message = h.sessionEvents().findLast((event) => event.type === "assistant/message").data.message;
  assert.deepEqual(message.content.map((block) => block.type), ["reasoning", "text"]);
});

test("under prefill, a cut answer is continued from its last character and the answer joins both parts", async (t) => {
  covers(t, "output-cut-recovery#answer-prefilled", "output-cut-recovery.answerContinuation:prefill");
  const h = await cut(t, { options: { answerContinuation: "prefill" }, script: [say("The answer is fo", { finish: "length" }), say("ur.")] });
  const answer = await h.send("What is two plus two?");
  assert.deepEqual([answer.reason, answer.text], ["completed", "The answer is four."]);
  const body = h.requests()[1].body;
  assert.deepEqual([body.messages.at(-1).role, textOf(body.messages.at(-1))], ["assistant", "The answer is fo"]);
  assert.equal(body.continue_final_message, true);
  assert.equal(body.add_generation_prompt, false);
  assert.equal(body.chat_template_kwargs?.enable_thinking, undefined);
});

test("under message, a cut answer is continued after a message asking to, and the answer joins both parts", async (t) => {
  covers(t, "output-cut-recovery#answer-asked", "output-cut-recovery.answerContinuation:message");
  const h = await cut(t, { script: [say("The answer is fo", { finish: "length" }), say("ur.")] });
  const answer = await h.send("What is two plus two?");
  assert.deepEqual([answer.reason, answer.text], ["completed", "The answer is four."]);
  const [partial, ask] = h.requests()[1].body.messages.slice(-2);
  assert.deepEqual([partial.role, textOf(partial)], ["assistant", "The answer is fo"]);
  assert.deepEqual([ask.role, textOf(ask)], ["user", CONTINUE_TEXT]);
  assert.equal(h.requests()[1].body.continue_final_message, undefined);
});

test("a cut answer that is an echo loop is not continued, and the turn ends max-tokens", async (t) => {
  covers(t, "output-cut-recovery#echo-not-continued");
  const h = await cut(t, { script: [say("I will check the file again now.\n".repeat(30), { finish: "length" })] });
  const answer = await h.send("Go.");
  assert.equal(answer.reason, "max-tokens");
  assert.equal(h.requests().length, 1);
  assert.deepEqual(records(h).map((record) => [record.kind, record.why]), [["left-cut", "echo"]]);
  assert.deepEqual(notices(h), [OUTPUT_LENGTH_WARNING]);
});

test("with two continuations, a third cut in the step is left cut with the output-limit warning", async (t) => {
  covers(t, "output-cut-recovery#continuations-capped", "output-cut-recovery.lengthContinuations:typical");
  const h = await cut(t, { script: [say("One, ", { finish: "length" }), say("two, ", { finish: "length" }), say("three, ", { finish: "length" })] });
  const answer = await h.send("Count.");
  assert.deepEqual([answer.reason, answer.text, answer.error], ["max-tokens", "One, two, three, ", false]);
  assert.equal(h.requests().length, 3);
  assert.deepEqual(records(h).map((record) => record.kind), ["continued", "continued", "left-cut"]);
  assert.equal(records(h)[2].why, "exhausted");
  assert.deepEqual(notices(h), [OUTPUT_LENGTH_WARNING]);
});

test("a thought cut again after its retry, with the window full, ends with the thinking-exhausted message", async (t) => {
  covers(t, "output-cut-recovery#thinking-exhausted");
  const full = { prompt_tokens: 7900, completion_tokens: 292 };
  const h = await cut(t, {
    contextWindow: 8192,
    options: { lengthContinuations: 1 },
    script: [say("", { reasoning: "Thinking at length.", finish: "length", usage: full }), say("", { reasoning: "Still thinking.", finish: "length", usage: full })],
  });
  const answer = await h.send("Solve it.");
  assert.deepEqual([answer.reason, answer.text], ["max-tokens", thinkingExhaustedText(8192)]);
  assert.equal(h.requests().length, 2);
  assert.deepEqual(notices(h), [thinkingExhaustedText(8192)]);
});

test("a thought cut again because the reply's cap was spent ends with the cap-spent message", async (t) => {
  covers(t, "output-cut-recovery#cap-spent");
  const spent = { prompt_tokens: 500, completion_tokens: 256 };
  const h = await cut(t, {
    features: ["output-cut-recovery", "output-token-cap"],
    options: { lengthContinuations: 1 },
    more: { options: { "output-token-cap": { maxOutputTokens: 256 } } },
    script: [say("", { reasoning: "Thinking.", finish: "length", usage: spent }), say("", { reasoning: "More.", finish: "length", usage: spent })],
  });
  const answer = await h.send("Solve it.");
  assert.deepEqual([answer.reason, answer.text], ["max-tokens", capSpentText(256)]);
  const body = h.requests()[1].body;
  assert.equal(body.max_tokens ?? body.max_completion_tokens, 256);
});

test("with no continuations a cut answer ends the turn max-tokens, not completed, with Kilo Code's warning", async (t) => {
  covers(t, "output-cut-recovery#off-warns", "output-cut-recovery.lengthContinuations:min");
  const h = await cut(t, { options: { lengthContinuations: 0 }, script: [say("Half an ans", { finish: "length" })] });
  const answer = await h.send("Answer.");
  assert.deepEqual([answer.reason, answer.error, answer.text], ["max-tokens", false, "Half an ans"]);
  assert.equal(h.requests().length, 1);
  assert.deepEqual(notices(h), [OUTPUT_LENGTH_WARNING]);
});

test("with no continuations a cut thought ends max-tokens with the reasoning variant of the warning", async (t) => {
  covers(t, "output-cut-recovery#off-warns", "output-cut-recovery.lengthContinuations:min");
  const h = await cut(t, { options: { lengthContinuations: 0 }, script: [say("", { reasoning: "Mulling.", finish: "length" })] });
  const answer = await h.send("Answer.");
  assert.equal(answer.reason, "max-tokens");
  assert.deepEqual(notices(h), [REASONING_LENGTH_WARNING]);
});

test("with answer continuation off a cut answer is left cut, while a cut thought is still retried", async (t) => {
  covers(t, "output-cut-recovery.answerContinuation:off");
  const h = await cut(t, { options: { answerContinuation: "off" }, script: [say("", { reasoning: "Mulling.", finish: "length" }), say("Half an ans", { finish: "length" })] });
  const answer = await h.send("Answer.");
  assert.deepEqual([answer.reason, answer.text], ["max-tokens", "Half an ans"]);
  assert.equal(h.requests().length, 2);
  assert.deepEqual(records(h).map((record) => [record.kind, record.what ?? record.why]), [["continued", "thought"], ["left-cut", "off"]]);
});

test("the largest number of continuations is accepted and a cut answer is continued", async (t) => {
  covers(t, "output-cut-recovery.lengthContinuations:max");
  const h = await cut(t, { options: { lengthContinuations: 10 }, script: [say("Hal", { finish: "length" }), say("f.")] });
  const answer = await h.send("Answer.");
  assert.deepEqual([answer.reason, answer.text], ["completed", "Half."]);
});

test("with no limit a cut answer is continued as many times as it is cut, and a cut thought is still retried with thinking off", async (t) => {
  covers(t, "output-cut-recovery.lengthContinuations:unlimited");
  const h = await cut(t, { options: { lengthContinuations: null }, script: [say("", { reasoning: "Thinking.", finish: "length" }), ...Array.from({ length: 12 }, (_, index) => say(`${index} `, { finish: "length" })), say("end.")] });
  const answer = await h.send("Count.");
  assert.deepEqual([answer.reason, answer.text], ["completed", "0 1 2 3 4 5 6 7 8 9 10 11 end."]);
  assert.equal(h.requests()[1].body.chat_template_kwargs?.enable_thinking, false);
});

test("continuations stay inside the cut step, so the step limit counts it once", async (t) => {
  covers(t, "output-cut-recovery#steps-not-counted");
  const h = await cut(t, {
    features: ["output-cut-recovery", "step-limit"],
    more: { options: { "step-limit": { maxSteps: 2, stepCounting: "requests", stepLimitAction: "final-pass" } }, spec: { agents: [{ tools: ["read"], models: [{ providerId: "scripted", modelId: "lead", contextWindow: 32000, maxOutput: 4096 }] }], files: { "a.txt": "alpha" } } },
    script: [call("read", { file_path: "a.txt" }), say("It says al", { finish: "length" }), say("pha.")],
  });
  const answer = await h.send("Read a.txt.");
  assert.deepEqual([answer.reason, answer.text], ["completed", "It says alpha."]);
  assert.equal(steps(h), 2);
  assert.equal(h.sessionEvents().some((event) => event.type === "plugin:littlewhale/step-limit" && event.data.kind === "final-pass"), false);
  assert.equal(h.requests()[2].body.tool_choice, undefined);
});

test("a continuation whose prompt would not fit in the window is not sent", async (t) => {
  covers(t, "output-cut-recovery#must-fit");
  const h = await cut(t, { contextWindow: 2000, script: [say(varied(2500), { finish: "length" })] });
  const answer = await h.send("Write a lot.");
  assert.equal(answer.reason, "max-tokens");
  assert.equal(h.requests().length, 1);
  assert.deepEqual(records(h).map((record) => [record.kind, record.why]), [["left-cut", "no-room"]]);
});
