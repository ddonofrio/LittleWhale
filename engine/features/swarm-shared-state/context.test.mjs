import assert from "node:assert/strict";
import { test } from "node:test";
import {
  contextText, dialogueText, fitDecision, handedText, hasConversation, NO_DIALOGUE_TEXT, receivedText, replacementSpan, RESERVE_TOKENS, resetResultText, roughTokens, tooLargeText,
} from "./context.mjs";

const MESSAGES = [
  { role: "system", content: [{ type: "text", text: "You are lead." }] },
  { role: "user", content: [{ type: "text", text: "Fix it." }], source: { kind: "user" } },
  { role: "user", content: [{ type: "text", text: "Memory changed." }], source: { kind: "littlewhale-swarm", form: "notice" } },
  { role: "assistant", content: [{ type: "reasoning", text: "hmm" }, { type: "text", text: "Reading." }, { type: "tool-call", name: "read", arguments: { file_path: "a" } }] },
  { role: "tool", content: [{ type: "text", text: "no such file" }], isError: true },
  { role: "user", content: [{ type: "text", text: "From a peer." }], source: { kind: "littlewhale-agent" } },
];

test("a whole context reads as each message under its role, tool calls and results included", () => {
  assert.equal(
    contextText(MESSAGES),
    [
      "## System\nYou are lead.",
      "## User\nFix it.",
      "## User\nMemory changed.",
      '## Assistant\n[thinking] hmm\nReading.\n[tool call read] {"file_path":"a"}',
      "## Tool result (error)\nno such file",
      "## User\nFrom a peer.",
    ].join("\n\n"),
  );
});

test("a dialogue holds what the agent and its users said, tool calls named, notices and reasoning left out", () => {
  assert.equal(dialogueText(MESSAGES), "User: Fix it.\n\nAgent: Reading.\n\nAgent called read\n\nUser: From a peer.");
  assert.equal(dialogueText([MESSAGES[0]]), NO_DIALOGUE_TEXT);
  assert.ok(hasConversation(MESSAGES));
  assert.ok(!hasConversation([MESSAGES[0]]));
});

test("a context loads when it fits, compacts the reader first when only that makes it fit, and is refused otherwise", () => {
  assert.equal(fitDecision({ size: 100, used: 100, window: null }), "load");
  assert.equal(fitDecision({ size: 1000, used: 1000, window: 32_000 }), "load");
  assert.equal(fitDecision({ size: 10_000, used: 20_000, window: 32_000 }), "compact-first");
  assert.equal(fitDecision({ size: 32_000 - RESERVE_TOKENS + 1, used: 0, window: 32_000 }), "too-large");
  assert.equal(roughTokens("abcde"), 2);
  assert.equal(tooLargeText("coder-1", 40000, 32000), "coder-1's context is about 40000 tokens and your window is 32000, so it does not fit even with your conversation compacted. Read its compacted context or its dialogue instead.");
});

test("the handover texts say whether the receiver takes the context now or when next launched", () => {
  assert.equal(handedText("coder-1", "full", true), "coder-1 continues from your context from its next step.");
  assert.equal(handedText("coder-1", "compacted", false), "coder-1 is not active. It will start from your compacted context when it is next launched.");
  assert.equal(resetResultText("coder-1", true), "coder-1 restarts from its original context at its next step.");
  assert.equal(receivedText("lead", "full", "## User\nhi"), "lead handed you its context in place of your conversation. Continue from it:\n\n## User\nhi");
});

const balancedAll = { before: () => true, after: () => true };

test("a handed context replaces every node after the system prompt", () => {
  assert.deepEqual(replacementSpan([0, 3, 5, 9], true, balancedAll), { kind: "replace", startSeq: 3, endSeq: 9, shadowedSeqs: [3, 5, 9] });
  assert.deepEqual(replacementSpan([2, 4], false, balancedAll), { kind: "replace", startSeq: 2, endSeq: 4, shadowedSeqs: [2, 4] });
});

test("a conversation with nothing after its system prompt has nothing to replace", () => {
  assert.deepEqual(replacementSpan([0], true, balancedAll), { kind: "empty" });
  assert.deepEqual(replacementSpan([], false, balancedAll), { kind: "empty" });
});

test("a span that would part a tool call from its result waits for a later step", () => {
  assert.deepEqual(replacementSpan([0, 3, 5], true, { before: () => true, after: (seq) => seq !== 5 }), { kind: "wait" });
  assert.deepEqual(replacementSpan([0, 3, 5], true, { before: (seq) => seq !== 3, after: () => true }), { kind: "wait" });
});
