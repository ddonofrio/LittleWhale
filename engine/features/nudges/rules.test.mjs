import assert from "node:assert/strict";
import { test } from "node:test";
import {
  actNudgeText, hasAnswerArtifact, isRestatement, isShortIntent, isToolError, MAX_NUDGES_AFTER_TOOLS, MAX_NUDGES_BEFORE_TOOLS, normalizeForRepeat, shouldNudge,
  shouldSuppress, TOOL_ERROR_NUDGE,
} from "./rules.mjs";

const fresh = { tools: ["read", "grep"], acted: false, nudges: 0, nudgesAfterTools: 0, lastNudged: "" };

test("the act nudge names the tools joined with or, Unsloth's text", () => {
  assert.equal(
    actNudgeText(["read", "grep"]),
    "You have access to enabled tools. If a tool is needed to satisfy the user's request or complete the action you described, call read or grep now. If no tool is needed, provide the final answer and follow the user's requested format.",
  );
  assert.match(actNudgeText([]), /call an available tool now/);
});

test("announcements of an action are intent", () => {
  for (const text of ["I'll search for the file now.", "Let me check the logs.", "I am going to read it.", "First, I open the file.", "Here's my plan:", "Now I look at it.", "Step 1: read the file", "I’m gonna fetch it"]) {
    assert.equal(isShortIntent(text), true, text);
  }
});

test("refusals, hand-backs, and help offers are not intent", () => {
  for (const text of ["I will not do that.", "Let me know if you need more.", "The file has 3 lines.", "I'll be happy to help.", "I will do my best."]) {
    assert.equal(isShortIntent(text), false, text);
  }
});

test("a reply of 2,000 characters or more is never a stall", () => {
  assert.equal(isShortIntent(`I'll search. ${"x".repeat(2000)}`), false);
  assert.equal(shouldNudge({ ...fresh, text: `I'll search. ${"x".repeat(2000)}` }), false);
});

test("a closed fence or a whole page is an answer artifact; an open fence is not", () => {
  assert.equal(hasAnswerArtifact("I'll write it:\n```js\nconsole.log(1)\n```\n"), true);
  assert.equal(hasAnswerArtifact("<html><body><p>Hi</p></body></html>"), true);
  assert.equal(hasAnswerArtifact("I'll write it:\n```js\nconsole.log(1)"), false);
  assert.equal(shouldNudge({ ...fresh, text: "I'll write it:\n```js\nconsole.log(1)\n```\n" }), false);
});

test("a stall is nudged up to three times before a tool ran, once after", () => {
  assert.equal(MAX_NUDGES_BEFORE_TOOLS, 3);
  assert.equal(MAX_NUDGES_AFTER_TOOLS, 1);
  assert.equal(shouldNudge({ ...fresh, text: "I'll search.", nudges: 2 }), true);
  assert.equal(shouldNudge({ ...fresh, text: "I'll search.", nudges: 3 }), false);
  assert.equal(shouldNudge({ ...fresh, text: "I'll search.", acted: true, nudges: 3, nudgesAfterTools: 0 }), true);
  assert.equal(shouldNudge({ ...fresh, text: "I'll search.", acted: true, nudgesAfterTools: 1 }), false);
});

test("no nudge without tools, or for the same stall the last nudge answered", () => {
  assert.equal(shouldNudge({ ...fresh, text: "I'll search.", tools: [] }), false);
  assert.equal(shouldNudge({ ...fresh, text: "I'll search!", lastNudged: "i'll SEARCH." }), false);
});

test("repeats are compared on words stripped of punctuation", () => {
  assert.equal(normalizeForRepeat('"Hello," World!  (x)'), "hello world x");
  assert.equal(normalizeForRepeat("value is < 5"), "value is < 5");
  assert.equal(isRestatement("I'll look.", "i'll look"), true);
  assert.equal(isRestatement("I'll look.", ""), false);
});

test("after a nudge, a plan to use a tool is hidden; answer words and pivots are kept", () => {
  assert.equal(shouldSuppress("I need to use the search tool.", "I'll search for the file now."), true);
  assert.equal(shouldSuppress("In summary, the file is missing.", "I'll search."), false);
  assert.equal(shouldSuppress("I need to use the search tool, but the file is missing anyway.", "I'll search."), false);
  assert.equal(shouldSuppress("I'll search for the file now.", "I'll search for the file now."), true);
  assert.equal(shouldSuppress("I'll look somewhere else.", "I'll search for the file now."), false);
  assert.equal(shouldSuppress("The file is missing.", "I'll search."), false);
});

test("a result that starts with an error prefix is a tool error", () => {
  assert.equal(isToolError("Error: no such file"), true);
  assert.equal(isToolError("  Exit code 1"), true);
  assert.equal(isToolError("All good. Error: none"), false);
  assert.equal(TOOL_ERROR_NUDGE, "\n\nThe tool call encountered an issue. Please try a different approach or rephrase your request.");
});
