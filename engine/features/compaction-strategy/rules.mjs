// The compaction-strategy feature's rules: the strategy an agent compacts with (with `by-provider` resolved from
// where its provider is), and the middle-out clip: which middle groups it drops, how it clips long texts, and the
// reply cap it sets. Pure functions over the items of surface.mjs.
//
// The middle-out clip is ported from Unsloth Studio (AGPL-3.0, commit 2453070),
// studio/backend/routes/inference.py `_truncate_middle_messages`, `_clip_reasoning_contents`,
// `_clip_long_contents`, and `_apply_overflow_truncation`.
import { isSummary, roleOf } from "./surface.mjs";

/** The strategies, in the order a form shows them. */
export const STRATEGIES = ["summary", "rolling", "checkpoint", "middleOut", "by-provider"];

/** Middle-out keeps at most this many groups at the end (Unsloth Studio, `_truncate_middle_messages`). */
export const MIDDLE_OUT_TAIL_GROUPS = 3;

/** The two clip rounds of middle-out: head and tail characters kept of a long text (Unsloth Studio, `_CLIP_KEEP_CHARS`). */
export const CLIP_ROUNDS = [1500, 400];

/** The marker put where middle-out cut a text (Unsloth Studio, `_CLIP_MARKER`). */
export const CLIP_MARKER = "\n[... truncated by context_overflow=truncate_middle ...]\n";

/** Middle-out aims the prompt at this share of the window (Unsloth Studio, `_OVERFLOW_PROMPT_TARGET_FRACTION`). */
export const MIDDLE_OUT_TARGET_FRACTION = 0.75;

/**
 * Whether a provider's address is on this machine or a private network: Unsloth Studio summarizes for cloud
 * connections and resets to a checkpoint for local engines (DECISIONS C3).
 * @param {string} baseURL
 * @returns {boolean}
 */
export function isLocalAddress(baseURL) {
  let host;
  try {
    host = new URL(baseURL).hostname.replace(/^\[|\]$/g, "").toLowerCase();
  } catch {
    return false;
  }
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host === "::1" || host.startsWith("fe80:") || /^f[cd][0-9a-f]{2}:/.test(host)) return true;
  const parts = host.split(".").map(Number);
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return false;
  const [a, b] = parts;
  return a === 127 || a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254) || a === 0;
}

/**
 * The strategy an agent compacts with.
 * @param {string} chosen  the agent's `compactionStrategy`
 * @param {string | null} baseURL  the address of the agent's provider
 * @returns {"summary" | "rolling" | "checkpoint" | "middleOut"}
 */
export function resolveStrategy(chosen, baseURL) {
  if (chosen !== "by-provider") return chosen;
  return baseURL && isLocalAddress(baseURL) ? "checkpoint" : "summary";
}

/**
 * The item indexes middle-out drops. Leading system and developer messages stay; the rest is grouped as Unsloth
 * Studio groups it (a tool result joins the group before it, every other message starts one); the first group and
 * the last three (at most all but one) stay; middle groups go oldest first until the prompt is at most `target`. A
 * group holding a summary, a protected item, or a message not on the surface yet is passed over.
 * @param {{ items: { seq: number | null, message: object | null, tokens: number, protected?: boolean }[], current: number, target: number }} input
 * @returns {{ drop: number[], after: number }}
 */
export function middleDrop({ items, current, target }) {
  let start = 0;
  while (start < items.length && ["system", "developer"].includes(roleOf(items[start].message))) start += 1;
  const groups = [];
  for (let at = start; at < items.length; at += 1) {
    if (roleOf(items[at].message) === "tool" && groups.length) groups.at(-1).push(at);
    else groups.push([at]);
  }
  const tail = Math.min(MIDDLE_OUT_TAIL_GROUPS, Math.max(1, groups.length - 1));
  const drop = [];
  let left = current;
  if (groups.length <= 1 + tail) return { drop, after: left };
  for (const group of groups.slice(1, -tail)) {
    if (left <= target) break;
    if (group.some((at) => items[at].protected || isSummary(items[at].message) || items[at].seq === null || items[at].seq === undefined)) continue;
    drop.push(...group);
    for (const at of group) left -= items[at].tokens;
  }
  return { drop, after: left };
}

/**
 * A text clipped to `keep` characters at each end with the marker between, or null when it is short enough.
 * @param {string} text
 * @param {number} keep
 * @returns {string | null}
 */
export function clipMiddle(text, keep) {
  if (typeof text !== "string" || text.length <= keep * 2 + CLIP_MARKER.length) return null;
  return text.slice(0, keep) + CLIP_MARKER + text.slice(-keep);
}

/**
 * The order middle-out clips in: tool results, then user messages but the last, then the last message. A protected
 * item (one another feature keeps, such as a pinned instruction) is never clipped.
 * @param {{ message: object | null, seq: number | null, protected?: boolean }[]} items
 * @returns {number[]}  item indexes of surface nodes it may rewrite
 */
export function clipOrder(items) {
  const onSurface = (at) => items[at].seq !== null && items[at].seq !== undefined && !isSummary(items[at].message) && !items[at].protected;
  const indexes = items.map((_, at) => at).filter(onSurface);
  const last = indexes.at(-1);
  const tools = indexes.filter((at) => roleOf(items[at].message) === "tool" && at !== last);
  const users = indexes.filter((at) => roleOf(items[at].message) === "user" && at !== last);
  const ending = last !== undefined && ["tool", "user"].includes(roleOf(items[last].message)) ? [last] : [];
  return [...tools, ...users, ...ending];
}

/**
 * The reply cap middle-out sets once it cut: the window's share above the target, at least 1024 tokens (Unsloth
 * Studio, `_apply_overflow_truncation`).
 * @param {number} window
 * @returns {number}
 */
export function middleOutReplyCap(window) {
  return Math.max(1024, Math.floor(window * (1 - MIDDLE_OUT_TARGET_FRACTION)));
}
