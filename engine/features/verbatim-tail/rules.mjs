// The verbatim-tail feature's rules: how many tokens and user turns a summary keeps word for word after it, and
// where the tail may start. Pure functions over the items of compaction-strategy/surface.mjs.
//
// The three cuts are DeepSeek Harness's (any balanced node; packages/compaction/compaction-basic/src/region.ts, MIT),
// Unsloth Studio's (a user turn; studio/backend/core/inference/cloud_compaction.py `tail_start`, AGPL-3.0, commit
// 2453070), and Kilo Code's (whole user turns, the oldest split when it does not fit; packages/core/src/session/
// compaction.ts `select`, MIT, commit 7c44bcc).
import { balancedCuts, isTurnStart, roleOf } from "../compaction-strategy/surface.mjs";

/** The tail's cut rules, in the order a form shows them. */
export const CUTS = ["anyMessage", "turnStart", "splitTurn"];

/**
 * The tokens a tail holds: a share of the budget, clamped.
 * @param {{ budget: number }} limits
 * @param {{ retainPercent: number, retainMinTokens: number, retainMaxTokens: number | null }} options
 * @param {number | null} thresholdPercent  the triggers' threshold; a retain share at or above it is one below it
 * @returns {number}
 */
export function retainTarget(limits, options, thresholdPercent = null) {
  const percent = thresholdPercent !== null && options.retainPercent >= thresholdPercent ? thresholdPercent - 1 : options.retainPercent;
  const share = Math.floor((limits.budget * Math.max(0, percent)) / 100);
  return Math.min(Math.max(share, options.retainMinTokens), options.retainMaxTokens ?? Infinity);
}

/**
 * Where the tail starts, as an item index: everything from `from` up to it is summarized.
 * @param {{ items: { seq: number | null, message: object | null, tokens: number }[], from: number, target: number, tailTurns: number | null, cut: string, tailZero?: boolean, startsTurn?: (message: object) => boolean }} input
 *   `tailZero`: keep only the current user message (an overflow); `startsTurn`: turnStartOf the agent
 * @returns {number}
 */
export function tailStart({ items, from, target, tailTurns, cut, tailZero = false, startsTurn = isTurnStart }) {
  const isUserTurn = (item) => startsTurn(item.message);
  const end = items.length;
  const firstEntering = items.findIndex((item) => item.seq === null || item.seq === undefined);
  const surfaceEnd = firstEntering < 0 ? end : firstEntering;
  const balanced = balancedCuts(items);
  const back = (index) => {
    let at = index;
    while (at > from && !balanced[at]) at -= 1;
    return at;
  };
  const users = [];
  for (let index = from; index < surfaceEnd; index += 1) if (isUserTurn(items[index])) users.push(index);
  if (tailZero) return firstEntering >= 0 ? back(surfaceEnd) : back(users.at(-1) ?? surfaceEnd);
  const cost = (start) => items.slice(start).reduce((total, item) => total + item.tokens, 0);
  const turnsFrom = (start) => users.filter((index) => index >= start).length + (firstEntering >= 0 && items.slice(firstEntering).some(isUserTurn) ? 1 : 0);
  const withinTurns = (start) => tailTurns === null || turnsFrom(start) <= tailTurns;

  if (cut === "anyMessage") {
    let start = surfaceEnd;
    while (start > from && cost(start - 1) <= target && withinTurns(start - 1)) start -= 1;
    return back(start);
  }
  // turnStart and splitTurn: whole user turns, newest first, the newest always kept.
  let start = users.length ? users.at(-1) : surfaceEnd;
  if (!users.length || !withinTurns(start)) start = surfaceEnd;
  for (let index = users.length - 2; index >= 0; index -= 1) {
    const earlier = users[index];
    if (cost(earlier) > target || !withinTurns(earlier)) {
      if (cut === "splitTurn") {
        // Kilo Code keeps what fits of the turn that does not: a later message of it, at a balanced cut.
        let split = start;
        while (split - 1 > earlier && cost(split - 1) <= target) split -= 1;
        if (split < start && withinTurns(split)) start = back(split) > earlier ? back(split) : start;
      }
      break;
    }
    start = earlier;
  }
  return back(start);
}
