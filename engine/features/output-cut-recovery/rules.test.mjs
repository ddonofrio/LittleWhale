import assert from "node:assert/strict";
import { test } from "node:test";
import {
  ACT_NOW_TEXT,
  capSpentText,
  CONTINUE_TEXT,
  continuationMessages,
  CUT_CALL_PROGRESS,
  CUT_CALL_TEXT,
  cutByWindow,
  decideCut,
  decideWindowCut,
  isRepetitionDominated,
  leavesMoreRoom,
  OUTPUT_LENGTH_WARNING,
  REASONING_LENGTH_WARNING,
  reportOf,
  thinkingExhaustedText,
  thoughtProgressText,
} from "./rules.mjs";

const out = (text = "", reasoning = "", calls = 0) => ({ text, reasoning, calls });
const decide = (output, { continued = 0, limit = 2, answerContinuation = "message" } = {}) => decideCut({ output, continued, limit, answerContinuation });

test("the texts are Unsloth Studio's and Kilo Code's, word for word", () => {
  assert.equal(ACT_NOW_TEXT, "You ran out of room while thinking, so nothing was produced. Stop thinking and act: call a tool or answer now. If it will not all fit, deliver the first part and continue after.");
  assert.equal(OUTPUT_LENGTH_WARNING, "The model hit its output limit, so this response may be incomplete.");
  assert.equal(REASONING_LENGTH_WARNING, "The model hit its output limit while reasoning and produced no actionable output. Try disabling reasoning or increasing the output limit.");
  assert.equal(CONTINUE_TEXT, "Continue exactly where you stopped.");
  assert.equal(thinkingExhaustedText(8192), "The model spent the whole of its 8192-token window on reasoning and had none left for an answer, twice in a row.\n\nTo get past this:\n- Lower the reasoning effort, or turn thinking off\n- Or raise the context length, so a thought and an answer both fit\n- Or ask for a smaller piece of the task at a time");
  assert.match(thinkingExhaustedText(null), /^The model spent the whole of its window on reasoning/);
  assert.equal(capSpentText(256), "The model used its whole output allowance of 256 tokens on reasoning and had none left for an answer.\n\nTo get past this:\n- Raise Max Tokens, so a thought and an answer both fit\n- Or lower the reasoning effort, or turn thinking off\n- Or ask for a smaller piece of the task at a time");
  assert.match(capSpentText(null), /whole output allowance on reasoning/);
});

test("a cut thought's progress is its last 600 characters after Where I had got to:", () => {
  assert.equal(thoughtProgressText("  short thought  "), "Where I had got to:\nshort thought");
  const long = `${"a".repeat(1000)}${"b".repeat(600)}`;
  assert.equal(thoughtProgressText(long), `Where I had got to:\n${"b".repeat(600)}`);
});

test("a long run repeated over most of the text is an echo; varied text, and text under 400 characters, are not", () => {
  const sentence = "The quick brown fox jumps over the lazy dog near the river bank. ";
  assert.equal(isRepetitionDominated(sentence.repeat(20)), true);
  assert.equal(isRepetitionDominated("line that repeats itself\n".repeat(30)), true);
  assert.equal(isRepetitionDominated(sentence.repeat(5)), false);
  const varied = Array.from({ length: 60 }, (_, index) => `Item ${index} is ${index * 7} units long.`).join(" ");
  assert.equal(isRepetitionDominated(varied), false);
  assert.equal(isRepetitionDominated(42), false);
});

test("a cut thought is retried, a cut answer continued in the chosen way", () => {
  assert.deepEqual(decide(out("", "thinking")), { kind: "thought" });
  assert.deepEqual(decide(out("Half an ans", "thought")), { kind: "answer", mode: "message" });
  assert.deepEqual(decide(out("Half"), { answerContinuation: "prefill" }), { kind: "answer", mode: "prefill" });
});

test("a cut reply is left as it is when off, exhausted, an echo, with calls, or empty", () => {
  assert.deepEqual(decide(out("Half"), { limit: 0 }), { kind: "stop", why: "off" });
  assert.deepEqual(decide(out("", "t"), { limit: 0 }), { kind: "stop", why: "off" });
  assert.deepEqual(decide(out("Half"), { answerContinuation: "off" }), { kind: "stop", why: "off" });
  assert.deepEqual(decide(out("", "t"), { answerContinuation: "off" }), { kind: "thought" });
  assert.deepEqual(decide(out("Half"), { continued: 2 }), { kind: "stop", why: "exhausted" });
  assert.deepEqual(decide(out("Half"), { continued: 500, limit: null }), { kind: "answer", mode: "message" }, "no limit is never exhausted");
  assert.deepEqual(decide(out("line again\n".repeat(60))), { kind: "stop", why: "echo" });
  assert.deepEqual(decide(out("Half", "", 1)), { kind: "stop", why: "calls" });
  assert.deepEqual(decide(out("", "")), { kind: "stop", why: "empty" });
});

test("a continuation adds the thought's progress and the act-now message, or the partial and the continue message", () => {
  assert.deepEqual(continuationMessages({ kind: "thought" }, out("", "pondering")), [
    { role: "assistant", text: "Where I had got to:\npondering" },
    { role: "user", text: ACT_NOW_TEXT },
  ]);
  assert.deepEqual(continuationMessages({ kind: "answer", mode: "message" }, out("Half an ")), [
    { role: "assistant", text: "Half an " },
    { role: "user", text: CONTINUE_TEXT },
  ]);
  assert.deepEqual(continuationMessages({ kind: "answer", mode: "prefill" }, out("Half")), []);
});

test("a reply the window cut is asked for again whatever it was writing, within the continuations", () => {
  const decide = (output, input = {}) => decideWindowCut({ output, continued: 0, limit: 2, answerContinuation: "message", ...input });
  assert.deepEqual(decide(out("Writing it.", "t", 1)), { kind: "call" });
  assert.deepEqual(decide(out("", "", 1), { answerContinuation: "off" }), { kind: "call" }, "a call is no answer");
  assert.deepEqual(decide(out("", "", 1), { continued: 500, limit: null }), { kind: "call" });
  assert.deepEqual(decide(out("", "", 1), { limit: 0 }), { kind: "stop", why: "calls" });
  assert.deepEqual(decide(out("", "", 1), { continued: 2 }), { kind: "stop", why: "exhausted" });
  assert.deepEqual(decide(out("Half")), { kind: "answer", mode: "message" });
  assert.deepEqual(decide(out("", "t")), { kind: "thought" });
});

test("a cut call is told after the text before it, or after a line that stands in for the call", () => {
  assert.deepEqual(continuationMessages({ kind: "call" }, out("Writing it.", "", 1)), [{ role: "assistant", text: "Writing it." }, { role: "user", text: CUT_CALL_TEXT }]);
  assert.deepEqual(continuationMessages({ kind: "call" }, out(" ", "t", 1)), [{ role: "assistant", text: CUT_CALL_PROGRESS }, { role: "user", text: CUT_CALL_TEXT }]);
});

test("asking again leaves more room the first time in a step, and then only with a smaller prompt", () => {
  assert.equal(leavesMoreRoom({ before: null, after: 900 }), true);
  assert.equal(leavesMoreRoom({ before: 900, after: 899 }), true);
  assert.equal(leavesMoreRoom({ before: 900, after: 900 }), false);
});

test("a cap that was only the window's room is the window's cut", () => {
  assert.equal(cutByWindow({ usage: { inputTokens: 7000, outputTokens: 900 }, window: 8192, cap: 900, capIsRoom: true }), true);
  assert.equal(cutByWindow({ usage: { inputTokens: 7000, outputTokens: 300 }, window: 8192, cap: 900, capIsRoom: true }), false);
  assert.equal(cutByWindow({ usage: { inputTokens: 7292, outputTokens: 900 }, window: 8192, cap: 900 }), true, "both were reached");
});

test("a thought filled the window when the prompt and the reply reach it, and spent the cap when the reply reached the cap", () => {
  assert.equal(cutByWindow({ usage: { inputTokens: 7000, outputTokens: 1190 }, window: 8192, cap: 4096 }), true);
  assert.equal(cutByWindow({ usage: { inputTokens: 100, outputTokens: 256 }, window: 8192, cap: 256 }), false);
  assert.equal(cutByWindow({ usage: { inputTokens: 100, outputTokens: 200 }, window: 8192, cap: null }), false);
  assert.equal(cutByWindow({ usage: null, window: null, cap: null }), true);
  assert.equal(cutByWindow({ usage: null, window: null, cap: 300 }), false);
});

test("a reply left cut reports Kilo Code's warnings, and a thought exhausted Unsloth Studio's messages as the answer", () => {
  assert.deepEqual(reportOf({ output: out("Half"), why: "off", byWindow: false, window: null, cap: 100 }), { notice: OUTPUT_LENGTH_WARNING, answer: null });
  assert.deepEqual(reportOf({ output: out("", "t"), why: "off", byWindow: false, window: null, cap: 100 }), { notice: REASONING_LENGTH_WARNING, answer: null });
  assert.deepEqual(reportOf({ output: out("Half"), why: "exhausted", byWindow: true, window: 10, cap: 100 }), { notice: OUTPUT_LENGTH_WARNING, answer: null });
  const window = thinkingExhaustedText(8192);
  assert.deepEqual(reportOf({ output: out("", "t"), why: "exhausted", byWindow: true, window: 8192, cap: 300 }), { notice: window, answer: window });
  const cap = capSpentText(300);
  assert.deepEqual(reportOf({ output: out("", "t"), why: "exhausted", byWindow: false, window: 8192, cap: 300 }), { notice: cap, answer: cap });
  assert.deepEqual(reportOf({ output: out("", "t"), why: "no-room", byWindow: true, window: 8192, cap: 300 }).answer, window);
  assert.equal(reportOf({ output: out(), why: "empty", byWindow: true, window: null, cap: null }), null);
});
