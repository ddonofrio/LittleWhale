// The instruction-pins feature's rules: which of the user's earlier messages are standing instructions, and which of
// them a compaction keeps. Pure functions over "items", one per surface node in request order (`{ seq, message }`).
//
// Ported from Unsloth Studio (AGPL-3.0, commit 2453070): studio/backend/core/inference/instruction_pin.py
// (`is_substantive`, its continuation list and punctuation, `pinned_instruction_ids`: 80 characters, 1024 tokens or a
// tenth of the budget, a too-large instruction skipped whole) and cloud_compaction.py (`apply_summary`: the heading
// pinned instructions are quoted under after a summary).
import { groupTurns, isSummary, isTurnStart, textOf } from "../compaction-strategy/surface.mjs";
import { DSH_CLOSE_TAG } from "../summary-compaction/texts.mjs";

/** The shortest message that is an instruction: a typed paragraph. */
export const INSTRUCTION_MIN_CHARS = 80;

/** The most tokens all pins together may hold. */
export const PIN_MAX_TOKENS = 1024;

/** The largest share of the prompt budget all pins together may hold. */
export const PIN_MAX_FRACTION = 0.1;

/** Messages that only ask to keep going: never an instruction, however they are punctuated. */
export const CONTINUATIONS = new Set([
  "continue", "continue please", "carry on", "go on", "go ahead", "keep going", "proceed", "next", "more", "yes", "y", "yeah", "yep", "ok", "okay", "k", "sure",
  "no", "n", "nope", "thanks", "thank you", "ta", "done", "good", "great", "fine", "please continue", "please carry on", "resume", "and", "then",
]);

/** Whitespace and punctuation, ellipses included, folded to one space before a message is compared. */
const PUNCTUATION = /[\s.,!?;:\-–—‥…]+/g;

/** The heading pinned instructions follow in a summary. */
export const KEPT_HEADING = "## Instructions kept word for word";

/**
 * Whether a user message is an instruction rather than a nudge to keep going: it carries something other than text
 * (an image, a file), or it is at least `minChars` long and not a continuation.
 * @param {{ role?: string, content?: unknown }} message
 * @param {number} [minChars]
 * @returns {boolean}
 */
export function isSubstantive(message, minChars = INSTRUCTION_MIN_CHARS) {
  if (message?.role !== "user") return false;
  if (Array.isArray(message.content) && message.content.some((block) => block && block.type !== "text")) return true;
  const text = textOf(message).trim();
  if (text.length < minChars) return false;
  return !CONTINUATIONS.has(text.toLowerCase().replace(PUNCTUATION, " ").trim());
}

/**
 * The most tokens the pins may hold under a prompt budget.
 * @param {number | null} budget
 * @returns {number}
 */
export function pinCeiling(budget) {
  return budget ? Math.min(PIN_MAX_TOKENS, Math.floor(budget * PIN_MAX_FRACTION)) : PIN_MAX_TOKENS;
}

/**
 * The seqs of the user messages pinned: the `count` newest substantive user turns before the newest one, newest
 * first, each charged with its turn group, a group that would pass the ceiling skipped whole. The newest turn is
 * kept by every compaction anyway; when its message has not entered the surface yet (`newestEntering`), every turn
 * on the surface is an earlier one.
 * @param {{ seq: number | null, message: object | null }[]} items
 * @param {{ count: number, ceiling: number, price: (messages: object[]) => number, newestEntering?: boolean, startsTurn?: (message: object) => boolean }} input  `startsTurn`: turnStartOf the agent
 * @returns {Set<number>}
 */
export function pinnedSeqs(items, { count, ceiling, price, newestEntering = false, startsTurn = isTurnStart }) {
  const pinned = new Set();
  if (count <= 0 || ceiling <= 0 || !items.length) return pinned;
  const groups = groupTurns(items);
  let newest = -1;
  for (let index = groups.length - 1; index >= 0 && newest < 0 && !newestEntering; index -= 1) if (groups[index].some((at) => startsTurn(items[at].message))) newest = index;
  let spent = 0;
  for (let index = groups.length - 1; index >= 0 && pinned.size < count; index -= 1) {
    if (index === newest) continue;
    const head = items[groups[index][0]];
    if (head.seq === null || head.seq === undefined || !startsTurn(head.message) || !isSubstantive(head.message)) continue;
    const cost = price(groups[index].map((at) => items[at].message).filter(Boolean));
    if (spent + cost > ceiling) continue;
    pinned.add(head.seq);
    spent += cost;
  }
  return pinned;
}

/**
 * The instructions an earlier summary kept word for word, as the text under its heading, or "".
 * @param {object} message  a summary message
 * @returns {string}
 */
export function keptBefore(message) {
  const text = textOf(message);
  const at = text.lastIndexOf(KEPT_HEADING);
  if (at < 0) return "";
  let kept = text.slice(at + KEPT_HEADING.length).trim();
  if (kept.endsWith(DSH_CLOSE_TAG)) kept = kept.slice(0, -DSH_CLOSE_TAG.length).trim();
  return kept;
}

/**
 * What a summary of a span keeps word for word: the instructions an earlier summary in the span kept, then the
 * pinned instructions inside it, under their heading, or nothing. A summary that merges an earlier one keeps what
 * that one kept, since the messages themselves are gone.
 * @param {{ message: object | null, protected?: boolean }[]} span
 * @param {(message: object) => boolean} [startsTurn]  turnStartOf the agent
 * @returns {string}
 */
export function keptText(span, startsTurn = isTurnStart) {
  const earlier = span.filter((item) => isSummary(item.message)).map((item) => keptBefore(item.message));
  const pinned = span.filter((item) => item.protected && startsTurn(item.message)).map((item) => textOf(item.message).trim());
  const kept = [...earlier, ...pinned].filter(Boolean);
  return kept.length ? `\n\n${KEPT_HEADING}\n${kept.join("\n\n")}` : "";
}
