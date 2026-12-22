// The tool-result-pruning feature's rules: which old tool results a prune shrinks, and to what. Pure functions over
// "items", one per surface node in request order (`{ seq, event, message, tokens }`, as compaction-strategy's
// surface.mjs reads them). They know no session and append nothing.
//
// `headTail` is ported from DeepSeek Harness's compaction-tool-result-pruner (MIT),
// packages/compaction/compaction-tool-result-pruner/src/config.ts and index.ts (`pruneContent`): text is cut by
// Unicode code point, rich blocks keep their order. `clearOld` is ported from Kilo Code's `SessionCompaction.prune`
// (MIT, commit 7c44bcc), packages/opencode/src/session/compaction.ts: newest first, the last two user turns skipped,
// the newest `PRUNE_PROTECT` tokens of tool output kept, nothing done unless more than `PRUNE_MINIMUM` would go.
import { isSummary, isTurnStart, roleOf } from "../compaction-strategy/surface.mjs";

/** The modes of `pruneToolResults`. */
export const MODES = ["off", "headTail", "clearOld"];

/** The moments of `pruneWhen`. */
export const MOMENTS = ["underPressure", "afterCompaction", "everyTurn"];

/** The marker put where the middle of a result was cut (DeepSeek Harness, config.ts `PRUNE_MARKER`). */
export const PRUNE_MARKER = "\n\n[... tool result middle pruned ...]\n\n";

/** What an old result reads once cleared (Kilo Code, compaction.ts and message-v2.ts). */
export const CLEARED = "[Old tool result content cleared]";

/**
 * Tools whose results are never cleared: Kilo Code's `PRUNE_PROTECTED_TOOLS` (`skill`), and LittleWhale's tools whose
 * results are the swarm's memory.
 */
export const PROTECTED_TOOLS = ["skill", "memory_read", "read_context"];

/** How many of the newest user turns `clearOld` leaves alone (Kilo Code: `turns < 2`). */
export const RECENT_TURNS = 2;

/** Unicode code points of a text. */
const points = (text) => Array.from(text);

/**
 * The code points of a result's text blocks; other blocks count nothing.
 * @param {object[]} blocks
 * @returns {number}
 */
export function textLength(blocks) {
  return blocks.reduce((total, block) => total + (block?.type === "text" ? points(block.text ?? "").length : 0), 0);
}

/**
 * A result's blocks with the middle of their text cut out, keeping the first `head` and the last `tail` code points
 * around the marker, or null when the text is not over `threshold` or the cut would not make it shorter.
 * @param {object[]} blocks
 * @param {{ threshold: number, head: number, tail: number }} limits
 * @returns {object[] | null}
 */
export function pruneHeadTail(blocks, { threshold, head, tail }) {
  if (!Array.isArray(blocks)) return null;
  const total = textLength(blocks);
  if (total <= threshold || head + tail >= total) return null;
  const removedStart = head;
  const removedEnd = total - tail;
  const out = [];
  let consumed = 0;
  let marked = false;
  for (const block of blocks) {
    if (block?.type !== "text") {
      out.push(block);
      continue;
    }
    const chars = points(block.text ?? "");
    const start = consumed;
    const end = start + chars.length;
    const headEnd = Math.min(chars.length, Math.max(0, removedStart - start));
    const tailStart = Math.min(chars.length, Math.max(0, removedEnd - start));
    const marker = start < removedEnd && end > removedStart && !marked ? PRUNE_MARKER : "";
    if (marker) marked = true;
    const text = chars.slice(0, headEnd).join("") + marker + chars.slice(tailStart).join("");
    if (text) out.push({ ...block, text });
    consumed = end;
  }
  return marked && textLength(out) < total ? out : null;
}

/**
 * The tool each call of the items called, by call id.
 * @param {{ message: object | null }[]} items
 * @returns {Map<string, string>}
 */
export function toolNames(items) {
  const names = new Map();
  for (const item of items) {
    if (roleOf(item.message) !== "assistant") continue;
    for (const block of item.message.content ?? []) if (block?.type === "tool-call") names.set(String(block.id), block.name);
  }
  return names;
}

/** Whether an item is a tool result a prune may rewrite: on the surface, with its event known. */
const prunable = (item) => roleOf(item.message) === "tool" && item.event?.type === "tool/result" && item.seq !== null && item.seq !== undefined;

/**
 * The results `headTail` cuts: every tool result over the threshold.
 * @param {{ seq: number, event: object | null, message: object | null }[]} items
 * @param {{ threshold: number, head: number, tail: number }} limits
 * @returns {{ item: object, content: object[] }[]}
 */
export function planHeadTail(items, limits) {
  const rewrites = [];
  for (const item of items) {
    if (!prunable(item)) continue;
    const content = pruneHeadTail(item.message.content, limits);
    if (content) rewrites.push({ item, content });
  }
  return rewrites;
}

/**
 * The results `clearOld` clears: walking newest first past the last two user turns, it stops at a summary or a
 * result already cleared, passes over protected tools and failed calls, keeps the newest `protectTokens` of tool
 * output, and takes the rest, but only when they add up to more than `minFreed` tokens.
 * @param {{ seq: number, event: object | null, message: object | null, tokens: number }[]} items
 * @param {{ protectTokens: number, minFreed: number, protectedTools?: string[], startsTurn?: (message: object) => boolean }} limits  `startsTurn`: turnStartOf the agent
 * @returns {{ rewrites: { item: object, content: object[] }[], freed: number, total: number }}
 */
export function planClearOld(items, { protectTokens, minFreed, protectedTools = PROTECTED_TOOLS, startsTurn = isTurnStart }) {
  const names = toolNames(items);
  let turns = 0;
  let total = 0;
  let freed = 0;
  const chosen = [];
  for (let index = items.length - 1; index >= 0; index -= 1) {
    const item = items[index];
    if (startsTurn(item.message)) turns += 1;
    if (turns < RECENT_TURNS) continue;
    if (isSummary(item.message)) break;
    if (!prunable(item) || item.message.isError) continue;
    if (protectedTools.includes(names.get(String(item.message.toolCallId)))) continue;
    if (isCleared(item.message.content)) break;
    total += item.tokens;
    if (total <= protectTokens) continue;
    freed += item.tokens;
    chosen.push(item);
  }
  if (freed <= minFreed) return { rewrites: [], freed: 0, total };
  return { rewrites: chosen.reverse().map((item) => ({ item, content: [{ type: "text", text: CLEARED }] })), freed, total };
}

/**
 * Whether a result's content is the cleared text.
 * @param {object[]} content
 * @returns {boolean}
 */
export function isCleared(content) {
  return Array.isArray(content) && content.length === 1 && content[0]?.type === "text" && content[0].text === CLEARED;
}

/**
 * Whether a prune runs at a moment, for an agent's mode and `pruneWhen`. A payload over the request-size limit is
 * pruned under every moment; `everyTurn` also prunes after each compaction, as Kilo Code does with pruning on.
 * @param {{ pruneToolResults: string, pruneWhen: string }} options
 * @param {"beforeCompaction" | "afterCompaction" | "turnEnd" | "payload"} moment
 * @returns {boolean}
 */
export function prunesAt(options, moment) {
  if (options.pruneToolResults === "off") return false;
  if (moment === "payload") return true;
  if (moment === "beforeCompaction") return options.pruneWhen === "underPressure";
  if (moment === "afterCompaction") return options.pruneWhen === "afterCompaction" || options.pruneWhen === "everyTurn";
  return options.pruneWhen === "everyTurn";
}
