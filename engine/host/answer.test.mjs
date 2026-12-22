import assert from "node:assert/strict";
import { test } from "node:test";
import { answerOf, errorSentence, MAX_TOKENS_TEXT, NO_TURN_TEXT, providerMessage } from "./answer.mjs";

const message = (text, usage) => ({ type: "assistant/message", data: { message: { content: [{ type: "reasoning", text: "…" }, { type: "text", text }] }, ...(usage ? { usage } : {}) } });
const end = (reason) => ({ type: "turn/end", data: { turn: 1, reason } });
const run = (...events) => [{ type: "turn/start", data: { turn: 1 } }, ...events];

test("a completed turn answers with the last text and the usage summed over its steps", () => {
  const answer = answerOf({
    session: "s",
    events: run(message("Calling.", { inputTokens: 10, outputTokens: 2, cacheReadTokens: 4 }), message("Done.", { inputTokens: 20, outputTokens: 3 }), end({ kind: "completed" })),
  });
  assert.deepEqual(answer, { text: "Done.", error: false, stopped: false, interrupted: false, reason: "completed", session: "s", usage: { input: 30, output: 5, cached: 4 }, cost: null });
});

test("a turn aborted by the user is stopped, or interrupted when the node was interrupted", () => {
  const events = run(end({ kind: "aborted", reason: { kind: "user" } }));
  assert.equal(answerOf({ session: "s", events }).reason, "stopped");
  assert.equal(answerOf({ session: "s", events }).stopped, true);
  const interrupted = answerOf({ session: "s", events, interrupted: true });
  assert.equal(interrupted.reason, "interrupted");
  assert.equal(interrupted.interrupted, true);
});

test("a turn cut by the token limit is max-tokens, with a sentence when it wrote nothing", () => {
  assert.equal(answerOf({ session: "s", events: run(end({ kind: "max-tokens" })) }).text, MAX_TOKENS_TEXT);
  assert.equal(answerOf({ session: "s", events: run(message("Half"), end({ kind: "max-tokens" })) }).text, "Half");
});

test("a failed turn answers with error true and the provider's words in a sentence", () => {
  const answer = answerOf({ session: "s", events: run(end({ kind: "error", error: { message: '400: {"message":"No such model."}', status: 400, code: "x" } })) });
  assert.equal(answer.error, true);
  assert.equal(answer.text, "The model request failed (HTTP 400): No such model.");
});

test("a feature's record of how it ended the turn gives the answer's reason, and its text when it has one", () => {
  const record = (turnEnd) => ({ type: "plugin:littlewhale/turn-lifecycle", data: { turn: 1, turnEnd } });
  const superseded = answerOf({ session: "s", events: run(message("Partial."), record({ reason: "superseded" }), end({ kind: "blocked" })) });
  assert.equal(superseded.reason, "superseded");
  assert.equal(superseded.text, "Partial.");
  assert.equal(superseded.error, false);
  const limited = answerOf({ session: "s", events: run(record({ reason: "tool-limit-no-answer", text: "No answer." }), end({ kind: "blocked" })) });
  assert.deepEqual([limited.reason, limited.text], ["tool-limit-no-answer", "No answer."]);
  assert.equal(answerOf({ session: "s", events: [...run(record({ reason: "superseded" }), end({ kind: "blocked" })), ...run(end({ kind: "completed" }))] }).reason, "completed");
  assert.equal(answerOf({ session: "s", events: run(record({ reason: "superseded" }), end({ kind: "aborted", reason: { kind: "user" } })) }).reason, "stopped");
});

test("a feature that records an error ending with a text gives the answer that text, not a request failure", () => {
  const record = { type: "plugin:littlewhale/structured-output", data: { turn: 1, turnEnd: { reason: "error", text: "Model did not produce structured output" } } };
  const answer = answerOf({ session: "s", events: run(message("Just prose."), record, end({ kind: "completed" })) });
  assert.deepEqual([answer.reason, answer.error, answer.text], ["error", true, "Model did not produce structured output"]);
  const bare = answerOf({ session: "s", events: run(message("x"), { ...record, data: { turn: 1, turnEnd: { reason: "error" } } }, end({ kind: "completed" })) });
  assert.equal(bare.text, errorSentence(undefined));
});

test("a run without a turn is an error saying so", () => {
  assert.equal(answerOf({ session: "s", events: [] }).text, NO_TURN_TEXT);
});

test("error sentences tell the user what to do for refused keys and rate limits", () => {
  assert.equal(errorSentence({ message: "401: bad key", status: 401 }), "The model provider refused the key (HTTP 401): bad key. Check the provider's API key.");
  assert.equal(errorSentence({ message: "slow down", status: 429 }), "The model provider is limiting requests (HTTP 429): slow down. Wait a moment and send again.");
  assert.equal(errorSentence(undefined), "The model request failed.");
});

test("the provider's message is read from a JSON body", () => {
  assert.equal(providerMessage('500: {"error":{"message":"Overloaded."}}'), "Overloaded.");
  assert.equal(providerMessage("plain  words\nhere"), "plain words here");
});

test("the answer's cost is what the cost-accounting feature recorded in the run", () => {
  const request = { kind: "request", turn: 1, step: 1, purpose: null, provider: "p", model: "m", tokens: { input: 10, cacheRead: 0, cacheWrite: 0, output: 2, reasoning: 0 }, counted: "provider", cost: 0.5, costFrom: "provider" };
  const answer = answerOf({
    session: "s",
    events: [
      { type: "turn/start", data: { turn: 1 } },
      { type: "plugin:littlewhale/cost-accounting", data: request },
      { type: "assistant/message", data: { message: { content: [{ type: "text", text: "Done." }] } } },
      { type: "turn/end", data: { reason: { kind: "completed" } } },
    ],
  });
  assert.equal(answer.cost.cost, 0.5);
  assert.equal(answer.cost.requests, 1);
  assert.deepEqual(answer.cost.tokens, request.tokens);
});

test("what a feature notes under the answer follows it, whoever gave its last text, and an answer without text is the note", () => {
  const note = (text) => ({ type: "plugin:littlewhale/long-commands", data: { answerNote: text } });
  const recorded = { type: "plugin:littlewhale/smart-planner", data: { turnEnd: { reason: "completed", text: "Done, and more." } } };
  const text = (...events) => answerOf({ session: "s", events: run(...events, end({ kind: "completed" })) }).text;
  assert.equal(text(message("Done."), note("Still running: x"), note("And y")), "Done.\n\nStill running: x\n\nAnd y");
  assert.equal(text(message("Done."), note("Still running: x"), recorded), "Done, and more.\n\nStill running: x");
  assert.equal(answerOf({ session: "s", events: [...run(message("One."), note("Old"), end({ kind: "completed" })), ...run(message("Two."), end({ kind: "completed" }))] }).text, "Two.", "a note is of its turn");
});
