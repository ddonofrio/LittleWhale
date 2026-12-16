import assert from "node:assert/strict";
import { test } from "node:test";
import { blockItems, carriedItems, CLOSE, completedToolAnswer, holdTarget, isSubstantive, neutralise, NOT_SEARCHABLE, OPEN, pick, renderBlock, SEARCHABLE } from "./rules.mjs";
import { applyBlock } from "./transforms.mjs";

const price = (text) => Math.ceil(text.length / 4);

test("continuations are not instructions; media is", () => {
  for (const text of ["continue", "OK.", "thanks!", "go on", " yes "]) assert.equal(isSubstantive(text), false, text);
  assert.equal(isSubstantive("Use French."), true);
  assert.equal(isSubstantive("", true), true);
});

test("the block's delimiters are defanged in a quoted item", () => {
  assert.equal(neutralise("say <carried_forward> and </carried_forward>"), "say ‹carried_forward> and ‹/carried_forward>");
});

test("items are picked newest first within both caps and returned oldest first, the opening pair kept together", () => {
  const entries = ["a", "b", "c", "d"].map((text) => ({ text, tokens: 10 }));
  assert.deepEqual(pick(entries, { maxTokens: 100, maxItems: 2 }), ["c", "d"]);
  assert.deepEqual(pick(entries, { maxTokens: 30, maxItems: 8, reserveOldest: true }), ["a", "b", "d"]);
});

test("carried items leave out continuations, cap the count at 8 and the tokens at a tenth of the budget, and merge a prior block", () => {
  const dropped = ["Rule 1.", "ok", ...Array.from({ length: 12 }, (_, index) => ({ text: `Rule ${index + 2}.` })).map((item) => item.text)].map((text) => ({ text }));
  const items = carriedItems({ dropped, prior: [], budget: 16000, price });
  assert.ok(items.length <= 8 && !items.includes("ok"));
  assert.ok(items.includes("Rule 1.") && items.includes("Rule 2."));
  const merged = carriedItems({ dropped: [{ text: "Rule 99." }], prior: items, budget: 16000, price });
  assert.ok(merged.length <= 8 && merged.includes("Rule 99."));
  assert.deepEqual(carriedItems({ dropped: [{ text: "x".repeat(1000) }], prior: [], budget: 1600, price }), []);
});

test("the block renders and reads back its items, ends with the sentence for the archive, and goes into the system message", () => {
  const text = renderBlock(["one", "two\nlines"], { searchable: false });
  assert.ok(text.startsWith(OPEN) && text.endsWith(CLOSE) && text.includes(NOT_SEARCHABLE));
  assert.deepEqual(blockItems(text), ["one", "two\nlines"]);
  assert.ok(renderBlock(["one"], { searchable: true, transcriptPath: "/t.md" }).includes(`${SEARCHABLE} The whole conversation so far is also saved as a transcript at /t.md.`));
  assert.equal(renderBlock([], { searchable: false }), "");
  const body = applyBlock({ messages: [{ role: "system", content: "You are lead." }, { role: "user", content: "hi" }] }, { text });
  assert.equal(body.messages[0].content, `You are lead.\n\n${text}`);
  assert.equal(applyBlock({ messages: [{ role: "user", content: "hi" }] }, { text }).messages[0].role, "system");
  // A Responses request carries its system prompt as the first item of its input.
  const responses = applyBlock({ input: [{ role: "developer", content: "You are lead." }, { role: "user", content: [{ type: "input_text", text: "hi" }] }] }, { text }, "responses");
  assert.equal(responses.input[0].content, `You are lead.\n\n${text}`);
  assert.equal(responses.messages, undefined);
  assert.deepEqual(applyBlock({ input: [{ role: "developer", content: [{ type: "input_text", text: "You are lead." }] }] }, { text }, "responses").input[0].content[1], { type: "input_text", text: `\n\n${text}` });
  assert.equal(applyBlock({ input: [{ role: "user", content: "hi" }] }, { text }, "responses").input[0].role, "system");
  assert.equal(holdTarget(1600), 1200);
});

test("the previous question and answer are found only when the answer closed a tool loop", () => {
  const user = (text, source) => ({ role: "user", content: [{ type: "text", text }], ...(source ? { source } : {}) });
  const assistant = (text) => ({ role: "assistant", content: [{ type: "text", text }] });
  const callBlock = { role: "assistant", content: [{ type: "tool-call", id: "1", name: "read", arguments: {} }] };
  const result = { role: "tool", content: [{ type: "text", text: "hi" }] };
  const reminder = user("<system-reminder>", { kind: "runtime-context" });
  const isStart = (message) => message.role === "user" && (!message.source || message.source.kind === "user");
  const loop = [{ role: "system", content: [] }, user("q"), callBlock, result, assistant("a"), reminder, user("next")];
  assert.deepEqual(completedToolAnswer(loop, 6, isStart), [1, 4]);
  const plain = [{ role: "system", content: [] }, user("q"), assistant("a"), user("next")];
  assert.equal(completedToolAnswer(plain, 3, isStart), null);
  const empty = [user("q"), callBlock, result, assistant(" "), user("next")];
  assert.equal(completedToolAnswer(empty, 4, isStart), null);
});
