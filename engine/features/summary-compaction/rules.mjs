// The summary-compaction feature's rules: how each style shows the summarizer the span (Kilo Code's serialized
// lines, Unsloth Studio's `<role>` transcript), how a long span is cut into chunks (Kilo Code's map-reduce, Unsloth
// Studio's fold), the reply cap, how a landed summary is framed and read back, and what a failure does. Pure
// functions over DeepSeek Harness messages.
//
// Ported from Kilo Code (MIT, commit 7c44bcc), packages/core/src/session/compaction.ts (`serialize`, `truncate`)
// and packages/opencode/src/kilocode/session/compaction-chunks.ts (the chunk constants); and from Unsloth Studio
// (AGPL-3.0, commit 2453070), studio/backend/core/inference/cloud_compaction.py (`render_transcript`,
// `summary_chunks`, `summary_max_tokens`, the transcript caps, `<think>` stripping, and `collect_summary`'s time-outs).
import { balancedCuts, roleOf } from "../compaction-strategy/surface.mjs";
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
/**
 * Unsloth Studio's other summary time-outs: the wait for the first chunk, at least 300 s or 50 prompt tokens a second
 * (`SUMMARY_FIRST_LINE_TIMEOUT_S`, `SUMMARY_MIN_PREFILL_TOKENS_PER_S`), and the longest wait between two chunks
 * (`SUMMARY_IDLE_TIMEOUT_S`).
 */
export const SUMMARY_FIRST_LINE_TIMEOUT_MS = 300_000;
export const SUMMARY_MIN_PREFILL_TOKENS_PER_S = 50;
export const SUMMARY_IDLE_TIMEOUT_MS = 120_000;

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
 * The wait for a summary call's first chunk (Unsloth Studio `summary_first_line_timeout`).
 * @param {number | undefined} promptTokens
 * @returns {number}  milliseconds
 */
export function summaryFirstChunkTimeout(promptTokens) {
  return Math.max(SUMMARY_FIRST_LINE_TIMEOUT_MS, Math.ceil(((promptTokens ?? 0) / SUMMARY_MIN_PREFILL_TOKENS_PER_S) * 1000));
}

/**
 * A summary call's watchdog (Unsloth Studio `collect_summary`): `expire` is called with "first" when no chunk came
 * within `firstMs`, "idle" when `idleMs` passed after a chunk without another, or "total" when `totalMs` passed since
 * the first chunk. Call `chunk()` on each chunk and `stop()` when the call ends.
 * @param {{ firstMs: number, idleMs?: number, totalMs: number }} limits
 * @param {(kind: "first" | "idle" | "total") => void} expire
 * @param {{ now?: () => number, setTimeout?: typeof setTimeout, clearTimeout?: typeof clearTimeout }} [clock]
 * @returns {{ chunk(): void, stop(): void }}
 */
export function summaryWatchdog({ firstMs, idleMs = SUMMARY_IDLE_TIMEOUT_MS, totalMs }, expire, clock = {}) {
  const now = clock.now ?? Date.now;
  const set = clock.setTimeout ?? setTimeout;
  const clear = clock.clearTimeout ?? clearTimeout;
  let deadline = null;
  let timer = set(() => expire("first"), firstMs);
  return {
    chunk() {
      const at = now();
      if (deadline === null) deadline = at + totalMs;
      clear(timer);
      const idle = at + idleMs;
      timer = idle < deadline ? set(() => expire("idle"), idleMs) : set(() => expire("total"), Math.max(0, deadline - at));
    },
    stop() {
      clear(timer);
    },
  };
}

/**
 * Why a summary call timed out, as its error says.
 * @param {"first" | "idle" | "total"} kind
 * @returns {string}
 */
export function timeoutText(kind) {
  if (kind === "first") return "the summary call sent nothing before its time-out";
  if (kind === "idle") return `the summary call sent nothing for ${SUMMARY_IDLE_TIMEOUT_MS / 1000} seconds`;
  return "the summary call ran past its total time";
}

/**
 * Why a summary call failed, as the failure policies read it.
 * @param {unknown} error
 * @returns {"cut" | "empty" | "payload" | "timeout" | "error"}
 */
export function failureKind(error) {
  const code = error?.code;
  if (code === "MAX_TOKENS") return "cut";
  if (code === "SUMMARY_TIMEOUT") return "timeout";
  if (code === "EMPTY_SUMMARY") return "empty";
  if (/request entity too large|function_payload_too_large/i.test(String(error?.message ?? ""))) return "payload";
  return "error";
}

/**
 * The span of a turn in progress that fills the prompt by itself: everything on the surface up to its last balanced
 * cut, and the message that opened it, which is kept. Null when no work followed that message.
 * @param {{ seq: number | null, message: object | null }[]} items
 * @param {{ from: number, startsTurn: (message: object) => boolean }} input  `from`: the first item after the system prompt
 * @returns {{ opening: number, end: number } | null}  item indexes
 */
export function turnSpan(items, { from, startsTurn }) {
  const entering = items.findIndex((item) => item.seq === null || item.seq === undefined);
  let end = entering < 0 ? items.length : entering;
  const balanced = balancedCuts(items);
  while (end > from && !balanced[end]) end -= 1;
  const opening = items.slice(0, end).findLastIndex((item, index) => index >= from && startsTurn(item.message));
  return opening >= 0 && items.slice(opening, end).some((item) => roleOf(item.message) === "assistant") ? { opening, end } : null;
}
