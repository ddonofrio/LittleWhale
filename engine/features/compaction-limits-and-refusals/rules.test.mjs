import assert from "node:assert/strict";
import { test } from "node:test";
import { describeOversize, exhaustedText, FLOOR_ADVICE, GENERIC_ADVICE, noRoomForReply, oversizeAdvice, rescued, roleOfPart, unservableToolText } from "./rules.mjs";

test("Kilo Code's exhausted text names the attempts", () => {
  assert.equal(exhaustedText(3), "Compaction exhausted: context still exceeds model limits after 3 attempts. Start a new session to continue.");
});

test("the advice names the part that dominates the prompt, or the floor, or says what to try", () => {
  assert.match(oversizeAdvice({ role: "user", part: 2100, irreducible: 2110, shared: 10, window: 2000 }), /^The message just sent does not fit on its own, so shortening the conversation will not help\./);
  assert.match(oversizeAdvice({ role: "tool", part: 1500, irreducible: 1510, shared: 10, window: 2000 }), /^Most of this prompt is a single tool result, so shortening the conversation will not help much\./);
  assert.equal(oversizeAdvice({ role: null, part: 0, irreducible: 2500, shared: 2500, window: 2000 }), FLOOR_ADVICE);
  assert.equal(oversizeAdvice({ role: null, part: 0, irreducible: 100, shared: 50, window: 2000 }), GENERIC_ADVICE);
  assert.equal(describeOversize(2100, 2000, "Advice."), "Message too long: 2100 tokens exceeds the 2000-token context window. Advice.");
});

test("the newest part is blamed only when it reaches 0.66 of the rest, once the shared prompt is subtracted from both", () => {
  const blamed = "Most of this prompt is the message just sent, so shortening the conversation will not help much. Increase the Context Length in Model settings, or send it in smaller pieces.";
  assert.equal(oversizeAdvice({ role: "user", part: 70, irreducible: 100, shared: 10, window: 200 }), blamed);
  assert.equal(oversizeAdvice({ role: "user", part: 69, irreducible: 100, shared: 10, window: 200 }), GENERIC_ADVICE);
  // Whether the part fits alone is measured without the shared prompt: 1950 of its own tokens fit a window of 2000.
  assert.equal(oversizeAdvice({ role: "user", part: 2050, irreducible: 2060, shared: 100, window: 2000 }), blamed);
});

test("a tool call leaves too little room below a sixteenth of the window plus 128, and its refusal names a lever", () => {
  assert.equal(noRoomForReply(1800, 2000), true);
  assert.equal(noRoomForReply(1700, 2000), false);
  assert.match(unservableToolText("write", 1800, 2000), /Nothing was written\. Increase the Context Length in Model settings, or ask for a smaller file, then try again\.$/);
  assert.match(unservableToolText("mystery", 1800, 2000), /or ask for less in one call, then try again\.$/);
});

test("a prompt over the window that came back under it with the reply's floor is rescued", () => {
  assert.equal(rescued({ initial: 2400, after: 1700, window: 2000, budget: 1600 }), true);
  assert.equal(rescued({ initial: 1900, after: 1700, window: 2000, budget: 1600 }), false);
  assert.equal(rescued({ initial: 2400, after: 1950, window: 2000, budget: 1600 }), false);
});

test("the dominant part's role tells a tool call's payload from a reply", () => {
  assert.equal(roleOfPart({ role: "assistant", content: [{ type: "tool-call" }] }), "assistant_tool_payload");
  assert.equal(roleOfPart({ role: "assistant", content: [{ type: "text" }] }), "assistant");
  assert.equal(roleOfPart(null), null);
});
