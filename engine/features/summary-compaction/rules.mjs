// The summary-compaction feature's rules: how each style shows the summarizer the span (Kilo Code's serialized
// lines, Unsloth Studio's `<role>` transcript), how a long span is cut into chunks (Kilo Code's map-reduce, Unsloth
// Studio's fold), the reply cap, how a landed summary is framed and read back, and what a failure does. Pure
// functions over DeepSeek Harness messages.
//
// Ported from Kilo Code (MIT, commit 7c44bcc), packages/core/src/session/compaction.ts (`serialize`, `truncate`)
// and packages/opencode/src/kilocode/session/compaction-chunks.ts (the chunk constants); and from Unsloth Studio
// (AGPL-3.0, commit 2453070), studio/backend/core/inference/cloud_compaction.py (`render_transcript`,
// `summary_chunks`, `summary_max_tokens`, the transcript caps, `<think>` stripping).
import { DSH_CLOSE_TAG, DSH_OPEN_TAG, DSH_PREAMBLE, UNSLOTH_HEADER } from "./texts.mjs";

/** The styles, chunkings, and failure policies, in the order a form shows them. */
export const STYLES = ["deepseek", "kilo", "unsloth"];
export const CHUNKINGS = ["none", "mapReduce", "fold"];
export const FAILURES = ["error", "retryThenError", "evict"];

/** Kilo Code's cap on a tool result in the serialized span (compaction.ts `TOOL_OUTPUT_MAX_CHARS`). */
export const KILO_TOOL_CHARS = 2000;
/** Kilo Code's map-reduce: chunk share of the usable window, concurrency, depth, chunk reply cap (compaction-chunks.ts). */
export const KILO_CHUNK_RATIO = 0.6;
export const KILO_CHUNK_MIN = 1000;
export const KILO_CONCURRENCY = 3;
export const KILO_DEPTH = 3;
export const KILO_CHUNK_OUTPUT = 2048;
/** Kilo Code's padding of an estimate and its room for the reply before it chunks (`ceil(tokens·1.3) + 2048 > usable`). */
export const KILO_CHUNK_PADDING = 1.3;

/** Unsloth Studio's transcript caps: a message, and a tool result or tool calls (cloud_compaction.py). */
export const UNSLOTH_MESSAGE_CHARS = 12000;
export const UNSLOTH_TOOL_CHARS = 3000;
/** Unsloth Studio's fold: at most this many sequential calls (`SUMMARY_MAX_CALLS`). */
export const UNSLOTH_MAX_CALLS = 8;
/** Unsloth Studio's summary reply cap: at most 4096, at least 1024, a quarter of the budget (`summary_max_tokens`). */
export const SUMMARY_MAX_TOKENS = 4096;
export const SUMMARY_MIN_TOKENS = 1024;
/** Unsloth Studio's total time for a summary call: at least 600 s, or 2 tokens a second of the cap. */
export const SUMMARY_TIMEOUT_MS = 600_000;
export const SUMMARY_MIN_DECODE_TOKENS_PER_S = 2;

const blocksOf = (message) => (Array.isArray(message?.content) ? message.content : typeof message?.content === "string" ? [{ type: "text", text: message.content }] : []);
const textBlocks = (message) => blocksOf(message).filter((block) => block?.type === "text").map((block) => block.text).join("\n");
const mediaName = (block) => `[Attached ${block.mimeType ?? block.attachment?.mimeType ?? "image"}: ${block.attachment?.name ?? block.name ?? "file"}]`;

/** Kilo Code's cut of a tool result. */
const kiloTruncate = (value) => (value.length <= KILO_TOOL_CHARS ? value : `${value.slice(0, KILO_TOOL_CHARS)}\n[truncated]`);

/**
 * Kilo Code's serialized lines of a span: `[User]:`, `[Assistant]:`, `[Assistant reasoning]:`, `[Assistant tool
 * call]:` with its `[Tool result]:` (cut at 2000 characters) or `[Tool error]:`, and media as `[Attached …]`.
 * @param {object[]} messages
 * @param {{ stripTools?: boolean }} [options]  leave tool results and media out (the payload retry)
 * @returns {string[]}
 */
export function kiloSerialize(messages, { stripTools = false } = {}) {
  const results = new Map(messages.filter((message) => message?.role === "tool").map((message) => [message.toolCallId, message]));
  const lines = [];
  for (const message of messages) {
    if (message?.role === "user") {
      const media = stripTools ? [] : blocksOf(message).filter((block) => block?.type === "image").map(mediaName);
      lines.push([`[User]: ${textBlocks(message)}`, ...media].join("\n"));
    } else if (message?.role === "assistant") {
      const parts = blocksOf(message).flatMap((block) => {
        if (block.type === "text") return [`[Assistant]: ${block.text}`];
        if (block.type === "reasoning") return block.text ? [`[Assistant reasoning]: ${block.text}`] : [];
        if (block.type !== "tool-call") return [];
        const call = `[Assistant tool call]: ${block.name}(${block.arguments ?? ""})`;
        const result = results.get(block.id);
        if (!result || stripTools) return [call];
        const text = blocksOf(result).map((item) => (item.type === "text" ? item.text : mediaName(item))).join("\n");
        return result.isError ? [call, `[Tool error]: ${text}`] : [call, `[Tool result]: ${kiloTruncate(text)}`];
      });
      if (parts.length) lines.push(parts.join("\n"));
    }
  }
  return lines;
}

/**
 * Unsloth Studio's transcript: `<role>` blocks, a message over 12000 characters (a tool result over 3000) cut to
 * its two halves around `[...]`, tool calls as `[tool calls]` lines, media as a placeholder.
 * @param {object[]} messages
 * @param {{ stripTools?: boolean }} [options]
 * @returns {string}
 */
export function unslothTranscript(messages, { stripTools = false } = {}) {
  const lines = [];
  for (const message of messages) {
    const role = message?.role ?? "user";
    if (role === "system" || role === "developer") continue;
    if (stripTools && role === "tool") continue;
    const limit = role === "tool" ? UNSLOTH_TOOL_CHARS : UNSLOTH_MESSAGE_CHARS;
    let text = blocksOf(message)
      .filter((block) => block?.type !== "tool-call" && block?.type !== "reasoning")
      .map((block) => (block.type === "text" ? block.text : stripTools ? "" : `[${block.type ?? "attachment"}]`))
      .filter((part) => part !== "")
      .join("\n")
      .trim();
    if (text.length > limit) text = `${text.slice(0, Math.floor(limit / 2))}\n[...]\n${text.slice(-Math.floor(limit / 2))}`;
    const calls = blocksOf(message).filter((block) => block?.type === "tool-call").map((block) => `${block.name || "tool"}(${block.arguments ?? ""})`).join("\n");
    if (calls) text = `${text ? `${text}\n` : ""}[tool calls]\n${calls.slice(0, UNSLOTH_TOOL_CHARS)}`;
    if (text) lines.push(`<${role}>\n${text}\n</${role}>`);
  }
  return lines.join("\n\n");
}

/**
 * The reply cap of a summary call.
 * @param {{ summaryMaxTokens: number | null, summaryScaleToBudget: boolean }} options
 * @param {{ budget: number | null }} limits
 * @param {number | null} outputLimit  the model's own output limit, for no limit
 * @returns {number | undefined}  undefined leaves it to the model
 */
export function summaryCap(options, limits, outputLimit = null) {
  const cap = options.summaryMaxTokens ?? outputLimit ?? undefined;
  if (!options.summaryScaleToBudget || !limits.budget) return cap;
  return Math.max(SUMMARY_MIN_TOKENS, Math.min(cap ?? SUMMARY_MAX_TOKENS, Math.floor(limits.budget / 4)));
}

/**
 * Cut priced messages into chunks of at most `size` tokens, never between a tool call and its result.
 * @param {{ message: object, tokens: number }[]} priced
 * @param {number} size
 * @returns {object[][]}
 */
export function chunkMessages(priced, size) {
  const chunks = [[]];
  let spent = 0;
  let open = 0;
  for (const { message, tokens } of priced) {
    if (chunks.at(-1).length && open === 0 && spent + tokens > size) {
      chunks.push([]);
      spent = 0;
    }
    chunks.at(-1).push(message);
    spent += tokens;
    if (message.role === "assistant") open += blocksOf(message).filter((block) => block.type === "tool-call").length;
    else if (message.role === "tool") open = Math.max(0, open - 1);
  }
  return chunks.filter((chunk) => chunk.length);
}

/**
 * Unsloth Studio's fold: chunks of at most `budget` tokens (a long message priced at what the transcript sends),
 * or an error when more than eight calls are needed.
 * @param {{ message: object, tokens: number }[]} priced
 * @param {number | null} budget
 * @returns {object[][]}
 */
export function foldChunks(priced, budget) {
  if (!budget || budget <= 0) return [priced.map((item) => item.message)];
  const chunks = chunkMessages(priced.map((item) => ({ message: item.message, tokens: Math.min(item.tokens, Math.floor(UNSLOTH_MESSAGE_CHARS / 3)) })), budget);
  if (chunks.length > UNSLOTH_MAX_CALLS) throw Object.assign(new Error(`Conversation needs more than ${UNSLOTH_MAX_CALLS} summary calls.`), { code: "SUMMARY_TOO_LONG" });
  return chunks;
}

/**
 * Whether Kilo Code summarizes a span in chunks: its padded estimate plus the reply does not fit the usable window.
 * @param {number} tokens
 * @param {number | null} usable
 * @returns {boolean}
 */
export function kiloNeedsChunks(tokens, usable) {
  return usable !== null && Math.ceil(tokens * KILO_CHUNK_PADDING) + KILO_CHUNK_OUTPUT > usable;
}

/**
 * Kilo Code's chunk size: 60% of the usable window, at least 1000 tokens.
 * @param {number | null} usable
 * @returns {number}
 */
export function kiloChunkSize(usable) {
  return Math.max(KILO_CHUNK_MIN, Math.floor((usable ?? 50000) * KILO_CHUNK_RATIO));
}

/**
 * A summary without a reasoning model's `<think>` block (Unsloth Studio).
 * @param {string} text
 * @returns {string}
 */
export function stripThink(text) {
  return text.replace(/<think>[\s\S]*?<\/think>/g, "").trim();
}

/**
 * The content of the summary node a style lands.
 * @param {string} style
 * @param {string} summary
 * @returns {{ type: "text", text: string }[]}
 */
export function frameSummary(style, summary) {
  if (style === "deepseek") return [{ type: "text", text: `${DSH_PREAMBLE}\n\n${DSH_OPEN_TAG}` }, { type: "text", text: summary }, { type: "text", text: DSH_CLOSE_TAG }];
  if (style === "unsloth") return [{ type: "text", text: `${UNSLOTH_HEADER}${summary.trim()}` }];
  return [{ type: "text", text: summary }];
}

/**
 * The total time a summary call may take (Unsloth Studio `summary_total_timeout`).
 * @param {number | undefined} maxTokens
 * @returns {number}  milliseconds
 */
export function summaryTimeout(maxTokens) {
  return Math.max(SUMMARY_TIMEOUT_MS, Math.ceil(((maxTokens ?? 0) / SUMMARY_MIN_DECODE_TOKENS_PER_S) * 1000));
}

/**
 * Why a summary call failed, as the failure policies read it.
 * @param {unknown} error
 * @returns {"cut" | "empty" | "payload" | "error"}
 */
export function failureKind(error) {
  const code = error?.code;
  if (code === "MAX_TOKENS") return "cut";
  if (code === "EMPTY_SUMMARY") return "empty";
  if (/request entity too large|function_payload_too_large/i.test(String(error?.message ?? ""))) return "payload";
  return "error";
}
