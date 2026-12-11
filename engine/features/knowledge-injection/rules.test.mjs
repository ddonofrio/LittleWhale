import assert from "node:assert/strict";
import { test } from "node:test";
import {
  exchangeMessages, inlineBlock, injectsFor, insertExchanges, MIN_DENSE_SCORE, parameterCount, queryText, SMALL_MODEL_MAX_B, styleOf, trimToFit, WHOLE_DOCUMENT_HEADROOM, wholeDocumentBudget,
  withoutInline,
} from "./rules.mjs";

test("a model's size is read from its id; a mixture of experts' active size is not its size", () => {
  assert.equal(parameterCount("qwen3-4b"), 4);
  assert.equal(parameterCount("meta-llama/Llama-3.1-70B-Instruct"), 70);
  assert.equal(parameterCount("qwen2.5-0.5b-instruct"), 0.5);
  assert.equal(parameterCount("qwen/qwen4-35b-a3b"), 35);
  assert.equal(parameterCount("qwen3-30b-a3b"), 30);
  assert.equal(parameterCount("gpt-4o-mini"), null);
  assert.equal(parameterCount("lead"), null);
});

test("injection is on for every model under on, none under off, and models of 9B or less or unknown under smallModels", () => {
  assert.equal(SMALL_MODEL_MAX_B, 9);
  assert.equal(MIN_DENSE_SCORE, 0.7);
  assert.equal(injectsFor("on", "llama-70b"), true);
  assert.equal(injectsFor("off", "qwen3-4b"), false);
  assert.equal(injectsFor("smallModels", "qwen3.5-9b"), true);
  assert.equal(injectsFor("smallModels", "llama-70b"), false);
  assert.equal(injectsFor("smallModels", "mystery"), true);
});

test("the style is a tool exchange only when the agent has the tool, unless forced", () => {
  assert.equal(styleOf("toolWhenOffered", true), "tool");
  assert.equal(styleOf("toolWhenOffered", false), "inline");
  assert.equal(styleOf("toolExchange", false), "tool");
  assert.equal(styleOf("inline", true), "inline");
});

test("the query is the user's own text, without attachments, pasted texts, or blocks put before it", () => {
  const message = { content: [{ type: "text", text: `${inlineBlock("x")}What does the report say?` }, { type: "text", text: "<attachment name=report.md>\nbody\n</attachment>" }, { type: "text", text: '[report.md is saved at attachments/report.md in your folder; open it with the read tool, where path = "attachments/report.md"]' }] };
  assert.equal(queryText(message), "What does the report say?");
  assert.equal(withoutInline(`${inlineBlock("x")}Hi`), "Hi");
});

test("whole documents fit the cap and the room less 512; 0 turns them off", () => {
  assert.equal(WHOLE_DOCUMENT_HEADROOM, 512);
  assert.equal(wholeDocumentBudget(6000, null), 6000);
  assert.equal(wholeDocumentBudget(6000, 4000), 3488);
  assert.equal(wholeDocumentBudget(0, 100000), 0);
  assert.equal(wholeDocumentBudget(6000, 100), 0);
});

test("passages are dropped from the tail until they fit, and none when the first does not", () => {
  const cost = (hits) => hits.reduce((total, hit) => total + hit, 0);
  assert.deepEqual(trimToFit([5, 5, 5], 11, cost), [5, 5]);
  assert.deepEqual(trimToFit([5, 5], null, cost), [5, 5]);
  assert.equal(trimToFit([20, 1], 10, cost), null);
});

test("an exchange goes after the run of user messages holding its anchor, once, and not when the anchor is gone", () => {
  const exchange = { callId: "rag_auto_0123456789ab", anchor: "Tell me about whales", query: "Tell me about whales", content: "<chunk>…</chunk>" };
  const messages = [{ role: "system", content: "s" }, { role: "user", content: "Tell me about whales" }, { role: "user", content: [{ type: "text", text: "<system-reminder>" }] }, { role: "assistant", content: "Sure." }];
  const { messages: out, inserted } = insertExchanges(messages, [exchange]);
  assert.deepEqual(inserted, [exchange.callId]);
  assert.deepEqual(out.map((message) => message.role), ["system", "user", "user", "assistant", "tool", "assistant"]);
  assert.deepEqual(out.slice(3, 5), exchangeMessages(exchange));
  assert.equal(out[3].tool_calls[0].function.name, "knowledge_search");
  assert.equal(out[3].tool_calls[0].function.arguments, '{"query":"Tell me about whales"}');
  assert.deepEqual(insertExchanges(out, [exchange]).inserted, [], "an exchange already there is not added twice");
  assert.deepEqual(insertExchanges([{ role: "user", content: "Other." }], [exchange]).messages, [{ role: "user", content: "Other." }]);
});
