// The rolling-drop feature's rules: which whole turns to drop, oldest first, until the prompt is under the trim
// target, the notice a drop may leave, and the placeholder text that keeps two user messages from touching. Pure
// functions over the items of compaction-strategy/surface.mjs.
//
// Ported from Unsloth Studio (AGPL-3.0, commit 2453070), studio/backend/core/inference/context_window.py
// `truncate_oldest_messages`, `fit_rolling_context`, and `_OMITTED_TOOL_EXCHANGE`.
import { evictionUnits, groupTurns, isDropMarker, isTurnStart, protectedGroups, roleOf } from "../compaction-strategy/surface.mjs";

/**
 * The assistant text put between two user messages that would otherwise touch, which strict chat templates reject.
 * Unsloth Studio's `_OMITTED_TOOL_EXCHANGE` (context_window.py).
 */
export const OMITTED_TOOL_EXCHANGE = "[Earlier tool exchange omitted from the rolling context window.]";

/** Each pass drops at least 5% of the prompt when a headroom is kept (Unsloth Studio's `min(0.95, keep_ratio)`). */
export const MIN_BITE_KEEP = 0.95;

/** Tokens kept for recalled passages when the conversation archive can be searched (Unsloth Studio, UH:881). */
export const RECALL_RESERVE = 2048;

/**
 * The notice a drop leaves, when the agent's `dropNotice` is on: LittleWhale's own text.
 * @param {number} turns  how many earlier turns are gone, those of earlier drops it replaces included
 * @param {boolean} searchable  whether the conversation archive can find them
 * @returns {string}
 */
export function dropNoticeText(turns, searchable) {
  const what = turns === 1 ? "1 earlier turn was" : `${turns} earlier turns were`;
  return `[${what} dropped to free context.${searchable ? ' Search them with knowledge_search, scope "conversation".' : ""}]`;
}

/**
 * The tokens a drop aims for: the threshold, less the recall reserve and the headroom.
 * @param {{ threshold: number, headroomPercent: number, recallReserve?: number }} input
 * @returns {number}
 */
export function trimTarget({ threshold, headroomPercent, recallReserve = 0 }) {
  const headroom = Math.floor((threshold * headroomPercent) / 100);
  return Math.max(1, threshold - recallReserve - headroom);
}

/**
 * Which items to drop: whole eviction units, oldest first, pass after pass, until the prompt is at most `target`.
 * @param {{ items: { seq: number | null, message: object | null, tokens: number, protected?: boolean }[], current: number, target: number, minBite: boolean, startsTurn?: (message: object) => boolean }} input  `startsTurn`: turnStartOf the agent
 * @returns {{ drop: number[], after: number, turns: number }}  item indexes, the tokens left, and how many user turns went
 */
export function planDrop({ items, current, target, minBite, startsTurn = isTurnStart }) {
  const groups = groupTurns(items);
  const held = protectedGroups(items, groups, startsTurn);
  const units = evictionUnits(items, groups, held).filter((unit) => unit.every((group) => groups[group].every((at) => items[at].seq !== null && items[at].seq !== undefined)));
  const dropped = new Set();
  let left = current;
  while (left > target) {
    let keep = target / Math.max(1, left);
    if (minBite) keep = Math.min(MIN_BITE_KEEP, keep);
    const goal = Math.floor(left * keep);
    let bit = false;
    for (const unit of units) {
      if (dropped.has(unit)) continue;
      if (left <= goal) break;
      dropped.add(unit);
      bit = true;
      for (const group of unit) for (const at of groups[group]) left -= items[at].tokens;
    }
    if (!bit) break;
  }
  const drop = [...dropped].flatMap((unit) => unit.flatMap((group) => groups[group]));
  const turns = drop.reduce((count, at) => count + (startsTurn(items[at].message) ? 1 : 0) + (isDropMarker(items[at].message) ? (items[at].message.source?.turns ?? 0) : 0), 0);
  return { drop: drop.sort((a, b) => a - b), after: left, turns };
}
