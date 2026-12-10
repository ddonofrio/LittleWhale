// The token estimators the token-budget feature prices a prompt with: `plain` (DeepSeek Harness's token meter,
// four characters a token), `padded` (the plain price times 1.3, as Kilo Code pads its estimate), and `dense`
// (Unsloth Studio's conservative estimate: a token for each non-ASCII character, two characters a token in long
// unbroken runs such as base64, four elsewhere). Pure functions of messages in DeepSeek Harness's shape
// (`{ role, content: [blocks] }`); they read no session and know no option.
//
// Ported from DeepSeek Harness, packages/llm/token-meter/src/estimate.ts (MIT), and Unsloth Studio,
// studio/backend/core/inference/context_window.py `estimate_messages_tokens_conservative` (AGPL-3.0).

/** The estimators, in the order a form shows them. */
export const ESTIMATORS = ["plain", "padded", "dense"];

/** Characters a token in plain text (DeepSeek Harness's `CHARS_PER_TOKEN`; Unsloth Studio's `// 4`). */
export const CHARS_PER_TOKEN = 4;

/** Structural tokens of one content block (DeepSeek Harness's `BLOCK_OVERHEAD`). */
export const BLOCK_OVERHEAD = 4;

/** Role framing of one message (DeepSeek Harness's `ROLE_OVERHEAD`). */
export const ROLE_OVERHEAD = 4;

/** Kilo Code's multiplier over its four-characters-a-token estimate (compaction-chunks.ts `needed`, "1.3x"). */
export const PADDING = 1.3;

/** Tokens of an image a route does not price (Unsloth Studio's portable default, U3.44). */
export const IMAGE_TOKENS = 1024;

/** Tokens of an image offloaded from requests (`offloaded: true`): every route sends a one-line placeholder for it. */
export const OFFLOADED_IMAGE_TOKENS = 64;

/** An unbroken run this long is priced as a blob (Unsloth Studio's `_DENSE_RUN_CHARS`: base64 wraps at 76). */
export const DENSE_RUN_CHARS = 64;

/** Characters a token inside such a run (Unsloth Studio's `_DENSE_RUN_CHARS_PER_TOKEN`). */
export const DENSE_RUN_CHARS_PER_TOKEN = 2;

const DENSE_RUN = new RegExp(`\\S{${DENSE_RUN_CHARS},}`, "gu");

/** The number of code points of a text at most 127. */
function asciiCount(text) {
  let count = 0;
  for (const char of text) if (char.codePointAt(0) <= 127) count += 1;
  return count;
}

/**
 * Tokens of one text under an estimator, without any framing.
 * @param {string} text
 * @param {string} estimator  one of ESTIMATORS
 * @returns {number}
 */
export function textTokens(text, estimator) {
  if (!text) return 0;
  if (estimator !== "dense") return Math.ceil(text.length / CHARS_PER_TOKEN);
  const length = [...text].length;
  const wide = length - asciiCount(text);
  let runs = 0;
  for (const match of text.matchAll(DENSE_RUN)) runs += asciiCount(match[0]);
  const plain = length - wide - runs;
  return wide + Math.floor(runs / DENSE_RUN_CHARS_PER_TOKEN) + Math.floor(plain / CHARS_PER_TOKEN);
}

/**
 * Tokens of one content block, framing included, before padding.
 * @param {{ type: string, text?: string, name?: string, arguments?: string }} block
 * @param {string} estimator
 * @returns {number}
 */
export function blockTokens(block, estimator) {
  switch (block?.type) {
    case "text":
    case "reasoning":
      return textTokens(block.text ?? "", estimator) + BLOCK_OVERHEAD;
    case "tool-call":
      return textTokens(block.name ?? "", estimator) + textTokens(typeof block.arguments === "string" ? block.arguments : JSON.stringify(block.arguments ?? {}), estimator) + BLOCK_OVERHEAD;
    case "image":
      return block.offloaded === true ? OFFLOADED_IMAGE_TOKENS : IMAGE_TOKENS;
    default:
      return textTokens(JSON.stringify(block ?? null), estimator) + BLOCK_OVERHEAD;
  }
}

/** A price padded as the estimator says. */
function padded(tokens, estimator) {
  return estimator === "padded" ? Math.ceil(tokens * PADDING) : tokens;
}

/**
 * Tokens of one model-visible message. A system message is priced as its joined text, as DeepSeek Harness prices
 * the system prompt (`estimateSystemMessage`); any other message as its blocks plus its role.
 * @param {{ role: string, content: unknown }} message
 * @param {string} estimator
 * @returns {number}
 */
export function messageTokens(message, estimator) {
  if (!message) return 0;
  const content = typeof message.content === "string" ? [{ type: "text", text: message.content }] : (message.content ?? []);
  if (message.role === "system") {
    const text = content.map((block) => (block?.type === "text" ? block.text.trim() : JSON.stringify(block))).filter(Boolean).join("\n\n");
    return text ? padded(textTokens(text, estimator) + ROLE_OVERHEAD, estimator) : 0;
  }
  let tokens = ROLE_OVERHEAD;
  for (const block of content) tokens += blockTokens(block, estimator);
  return padded(tokens, estimator);
}

/**
 * Tokens of several messages.
 * @param {object[]} messages
 * @param {string} estimator
 * @returns {number}
 */
export function messagesTokens(messages, estimator) {
  let total = 0;
  for (const message of messages ?? []) total += messageTokens(message, estimator);
  return total;
}

/**
 * Tokens of a request's tool schemas, as DeepSeek Harness prices them (`estimateToolsTokens`).
 * @param {unknown[] | undefined} tools
 * @param {string} estimator
 * @returns {number}
 */
export function toolsTokens(tools, estimator) {
  if (!Array.isArray(tools) || tools.length === 0) return 0;
  return padded(textTokens(JSON.stringify(tools), estimator) + BLOCK_OVERHEAD, estimator);
}

/**
 * The tokens a provider's usage says a request took: its prompt, cache included, and its answer. DeepSeek Harness's
 * `usageTokens` (token-meter/src/index.ts).
 * @param {{ inputTokens?: number, outputTokens?: number, cacheReadTokens?: number, cacheWriteTokens?: number } | undefined} usage
 * @returns {number | null}  null when there is no usage
 */
export function usageTokens(usage) {
  if (!usage || typeof usage.inputTokens !== "number") return null;
  return usage.inputTokens + (usage.cacheReadTokens ?? 0) + (usage.cacheWriteTokens ?? 0) + (usage.outputTokens ?? 0);
}
