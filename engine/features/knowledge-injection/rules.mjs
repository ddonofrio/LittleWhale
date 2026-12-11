// The knowledge-injection feature's rules: which models count as small, what a turn's query is, when attached
// documents go in whole, how retrieved passages are trimmed to fit, how they are shown (a tool exchange, or a block
// before the user's text), and how a request gains the exchange when it is built. Pure functions.
//
// Ported from Unsloth Studio (AGPL-3.0, commit 2453070): studio/backend/core/inference/tools.py
// (`build_synthetic_search_exchange`, `_build_rag_autoinject`'s trimming and fallbacks, `_whole_doc_budget`'s 512
// tokens, `rag_auto_` call ids), the frontend's `resolveAutoInject` and `AUTOINJECT_AUTO_MAX_SIZE_B`
// (studio/frontend/src/features/chat/api/chat-adapter.ts), and studio/backend/core/rag/config.py
// (`RAG_AUTOINJECT_MIN_SCORE`, `RAG_AUTOINJECT_TOP_K`, `RAG_WHOLE_DOC_MAX_TOKENS`). The inline block is LittleWhale's.

/** The similarity a passage must reach to be injected; a passage found by words alone never qualifies (Unsloth Studio). */
export const MIN_DENSE_SCORE = 0.7;

/** Passages injected at most (Unsloth Studio `RAG_AUTOINJECT_TOP_K`). */
export const INJECT_TOP_K = 4;

/** The largest model, in billions of parameters, that `smallModels` injects for (Unsloth Studio `AUTOINJECT_AUTO_MAX_SIZE_B`). */
export const SMALL_MODEL_MAX_B = 9;

/** Tokens kept free of whole documents for the tool's framing and the template (Unsloth Studio `_whole_doc_budget`). */
export const WHOLE_DOCUMENT_HEADROOM = 512;

/** The call id an injected exchange's call carries starts with this (Unsloth Studio). */
export const CALL_PREFIX = "rag_auto_";

/** The tool an injected exchange names. */
export const TOOL_NAME = "knowledge_search";

/** The inline block's delimiters and explanation, LittleWhale's own. */
export const INLINE_OPEN = "<retrieved_knowledge>";
export const INLINE_CLOSE = "</retrieved_knowledge>";
export const INLINE_EXPLANATION = "Passages from your folder that match this message, retrieved automatically and quoted verbatim. Use them if they answer it.";

/** The request field the injected exchanges' call ids travel in to the gateway. */
export const FIELD = "knowledgeInjection";

/** The folder of the node where each injected exchange is kept for the gateway, by call id. */
export const EXCHANGES_FOLDER = "knowledge-injections";

/**
 * A model's size in billions of parameters, read from its id (`qwen3-4b`, `Llama-3.1-70B-Instruct`, `0.5b`); the
 * active size of a mixture of experts (`-a3b`) is not its size. Null when the id names none.
 * @param {string} modelId
 * @returns {number | null}
 */
export function parameterCount(modelId) {
  for (const match of String(modelId ?? "").matchAll(/(^|[^a-z0-9.])(\d+(?:\.\d+)?)b(?![a-z0-9])/gi)) {
    const before = String(modelId).slice(0, match.index + match[1].length);
    if (/a$/i.test(before)) continue;
    return Number(match[2]);
  }
  return null;
}

/**
 * Whether injection is on for a model: always under `on`, never under `off`, and under `smallModels` for a model of
 * at most 9 billion parameters, or one whose size its id does not say (`resolveAutoInject`).
 * @param {"off" | "on" | "smallModels"} mode
 * @param {string} modelId
 * @returns {boolean}
 */
export function injectsFor(mode, modelId) {
  if (mode === "on") return true;
  if (mode !== "smallModels") return false;
  const size = parameterCount(modelId);
  return size === null || size <= SMALL_MODEL_MAX_B;
}

/**
 * The style of an agent's injection: a tool exchange, or a block before the user's text. `toolWhenOffered` makes it a
 * tool exchange only when the agent has knowledge_search, so the forged call names a tool it has.
 * @param {"toolExchange" | "inline" | "toolWhenOffered"} option
 * @param {boolean} hasTool
 * @returns {"tool" | "inline"}
 */
export function styleOf(option, hasTool) {
  if (option === "toolExchange") return "tool";
  if (option === "inline") return "inline";
  return hasTool ? "tool" : "inline";
}

const ATTACHMENT_BLOCK = /^(<attachment name=|<pasted_text name=|\[[^\]\n]*(saved at|its text is below))/;

/**
 * The user's own text in a message: its text blocks, without the attachments and pasted texts the
 * attachments-in-context feature delivers as blocks of their own, nor a block a recall or an injection put first.
 * @param {{ content?: unknown }} message
 * @returns {string}
 */
export function queryText(message) {
  const content = typeof message?.content === "string" ? [{ type: "text", text: message.content }] : (message?.content ?? []);
  return content
    .filter((block) => block?.type === "text" && !ATTACHMENT_BLOCK.test(block.text.trimStart()))
    .map((block) => withoutInline(withoutLeadingBlock(block.text, "<recalled_conversation>", "</recalled_conversation>")))
    .join(" ")
    .trim();
}

/** A text without a block it starts with, between `open` and `close`, and the blank line after it. */
function withoutLeadingBlock(text, open, close) {
  if (!text.startsWith(`${open}\n`)) return text;
  const end = text.indexOf(`\n${close}\n\n`);
  return end < 0 ? text : text.slice(end + close.length + 3);
}

/**
 * A text without the inline knowledge block it starts with.
 * @param {string} text
 * @returns {string}
 */
export function withoutInline(text) {
  return withoutLeadingBlock(String(text ?? ""), INLINE_OPEN, INLINE_CLOSE);
}

/**
 * The inline block before the user's text.
 * @param {string} passages  rendered `<chunk>` blocks
 * @returns {string}
 */
export function inlineBlock(passages) {
  return `${INLINE_OPEN}\n${INLINE_EXPLANATION}\n${passages}\n${INLINE_CLOSE}\n\n`;
}

/**
 * The tokens whole documents may take: the cap, and no more than the room left less the headroom; the cap alone when
 * the room is unknown.
 * @param {number} cap  `wholeDocumentMaxTokens`; 0 is off
 * @param {number | null} room
 * @returns {number}
 */
export function wholeDocumentBudget(cap, room) {
  if (!(cap > 0)) return 0;
  return room === null || room === undefined ? cap : Math.max(0, Math.min(cap, room - WHOLE_DOCUMENT_HEADROOM));
}

/**
 * Passages dropped from the tail until their rendering fits, never below `keep`; null when even those do not fit
 * (`_trim`).
 * @template T
 * @param {T[]} hits
 * @param {number | null} maxTokens  null: anything fits
 * @param {(hits: T[]) => number} cost
 * @param {number} [keep]
 * @returns {T[] | null}
 */
export function trimToFit(hits, maxTokens, cost, keep = 1) {
  if (maxTokens === null || maxTokens === undefined) return hits;
  let kept = [...hits];
  while (kept.length > Math.max(1, keep) && cost(kept) > maxTokens) kept = kept.slice(0, -1);
  return kept.length && cost(kept) <= maxTokens ? kept : null;
}

/**
 * The two messages of an injected exchange as a Chat Completions request carries them (`build_synthetic_search_exchange`).
 * @param {{ callId: string, query: string, content: string }} exchange
 * @returns {object[]}
 */
export function exchangeMessages({ callId, query, content }) {
  return [
    { role: "assistant", content: "", tool_calls: [{ id: callId, type: "function", function: { name: TOOL_NAME, arguments: JSON.stringify({ query }) } }] },
    { role: "tool", name: TOOL_NAME, tool_call_id: callId, content },
  ];
}

/** The text of a Chat Completions message. */
const wireText = (message) => (typeof message?.content === "string" ? message.content : (message?.content ?? []).map((part) => (typeof part?.text === "string" ? part.text : "")).join(""));

/**
 * A request's messages with each exchange after the run of user messages that holds its anchor, the newest such run
 * when the anchor is said twice; an exchange whose anchor is gone (compacted away) is left out.
 * @param {object[]} messages  a Chat Completions request's
 * @param {{ anchor: string, callId: string, query: string, content: string }[]} exchanges  oldest first
 * @returns {{ messages: object[], inserted: string[] }}  `inserted`: the call ids put in
 */
export function insertExchanges(messages, exchanges) {
  const out = [...messages];
  const inserted = [];
  for (const exchange of [...exchanges].reverse()) {
    if (out.some((message) => message.tool_calls?.some?.((call) => call.id === exchange.callId))) continue;
    const at = out.findLastIndex((message) => message.role === "user" && wireText(message).includes(exchange.anchor));
    if (at < 0) continue;
    let end = at + 1;
    while (end < out.length && out[end].role === "user") end += 1;
    out.splice(end, 0, ...exchangeMessages(exchange));
    inserted.push(exchange.callId);
  }
  return { messages: out, inserted };
}
