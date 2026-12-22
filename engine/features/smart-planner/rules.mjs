// The smart-planner feature's rules: when an agent's planner is called, what happens to an agent's final answer, and
// which part of its chat fits a planner's window. Plain functions of values; the options' names are feature.mjs's.
// They call no model and change no plan.
import { currentTask, isPlanned, openTasks } from "./tree.mjs";

const MINUTE = 60_000;

/** The least of two limits, where null is no limit. */
const least = (a, b) => (a === null ? b : b === null ? a : Math.min(a, b));

/**
 * After how many of the agent's calls, and how many minutes, its planner looks again: what the planner asked, or the
 * options' own when it asked nothing, never more than the longest the options allow.
 * @param {{ afterCalls: number | null, afterMinutes: number | null }} asked
 * @param {{ reviewAfterCalls: number, reviewAfterMinutes: number, longestCalls: number | null, longestMinutes: number | null }} options
 * @returns {{ calls: number | null, minutes: number | null }}
 */
export function cadenceOf(asked, options) {
  const named = asked.afterCalls !== null || asked.afterMinutes !== null;
  return {
    calls: least(named ? asked.afterCalls : options.reviewAfterCalls, options.longestCalls),
    minutes: least(named ? asked.afterMinutes : options.reviewAfterMinutes, options.longestMinutes),
  };
}

/**
 * Why an agent's planner is called before its next step, or null when it is not yet time. Nothing is due while the
 * agent has done nothing since the last review.
 * @param {object} input
 * @param {import("./tree.mjs").PlanNode} input.node
 * @param {{ calls: number, since: number, taskCalls: number, corrections: number, spoke: boolean, failures: number }} input.work
 *   the agent's calls and the time since the last review; its calls on the current task since the planner was last
 *   asked whether to split it; the corrections since then; whether the user wrote to it since; the reviews in a row
 *   that failed
 * @param {number} input.now
 * @param {object} input.options
 * @returns {{ why: "planning" | "calls" | "minutes" | "message" | "large" | "corrected", split: boolean } | null}
 *   `split`: the planner is asked whether the work has to be split
 */
export function reviewDue({ node, work, now, options }) {
  if (!work.calls) return null;
  // After reviews that failed it is tried again at the next step, then ever later, so a planner that is away does not
  // hold up every step of the work.
  if (work.failures > 0 && work.calls < Math.min(2 ** (work.failures - 1), options.reviewAfterCalls)) return null;
  if (options.callsBeforeSplit !== null && currentTask(node) && work.taskCalls >= options.callsBeforeSplit) return { why: "large", split: true };
  if (options.correctionsBeforeSplit !== null && work.corrections >= options.correctionsBeforeSplit) return { why: "corrected", split: true };
  if (work.spoke) return { why: "message", split: false };
  if (options.everyStepUntilPlanned && !isPlanned(node)) return { why: "planning", split: false };
  const cadence = cadenceOf(node.review, options);
  if (cadence.calls !== null && work.calls >= cadence.calls) return { why: "calls", split: false };
  if (cadence.minutes !== null && now - work.since >= cadence.minutes * MINUTE) return { why: "minutes", split: false };
  return null;
}

/**
 * What happens to an agent's final answer before it reaches its parent.
 *
 * - `pass`: the agent only talked: it ran nothing in this turn, has nothing open, and asks nothing. Nothing is
 *   recorded.
 * - `refuse`: the harness sends it back by rule, without asking a model.
 * - `review`: its planner decides.
 * - `stuck`: it answered this many times in a row without doing anything between; the answer goes through as it is.
 *
 * An answer the output limit cut is no delivery: the agent is told to go on. An agent that ran nothing in this turn
 * but has open tasks may only have answered a question, so its planner reads what it was. One that asks something
 * before it did anything may be putting off work it could start on, so its planner reads that too.
 * @param {{ acted: boolean, open: number, refusals: number, held: number, cut: boolean, asks: boolean }} input  `refusals`: answers
 *   refused by rule since a task last ended or the planner last judged one; `held`: answers in a row sent back with no
 *   tool call between them
 * @param {{ ruleRefusals: number, stuckAnswers: number }} options
 * @returns {"pass" | "refuse" | "review" | "stuck"}
 */
export function gateOf({ acted, open, refusals, held, cut, asks }, { ruleRefusals, stuckAnswers }) {
  if (!acted && !open) return asks && !cut && held < stuckAnswers ? "review" : "pass";
  if (held >= stuckAnswers) return "stuck";
  if (cut) return "refuse";
  if (open && acted && refusals < ruleRefusals) return "refuse";
  return "review";
}

/** Whether a text asks something: a question mark, of any script, that ends a word. */
export const asksIn = (text) => /[?？؟](?=$|[\s"'’”)\]*_])/u.test(text);

/**
 * The newest entries of a chat that fit a number of tokens, whole: the oldest are left out first. An entry too long
 * for the room on its own is left out with those before it.
 * @template {{ tokens: number }} E
 * @param {E[]} entries  in order
 * @param {number} room
 * @returns {{ kept: E[], dropped: number }}
 */
export function newestThatFit(entries, room) {
  let left = room;
  let from = entries.length;
  while (from > 0 && entries[from - 1].tokens <= left) {
    from -= 1;
    left -= entries[from].tokens;
  }
  return { kept: entries.slice(from), dropped: from };
}

/**
 * The tokens of a planner's prompt: the option, or the model's own window when that is smaller, less what is kept for
 * its reply, which is never more than a quarter.
 * @param {{ windowTokens: number, replyTokens: number, modelWindow: number | null }} input
 * @returns {{ window: number, prompt: number }}
 */
export function promptRoom({ windowTokens, replyTokens, modelWindow }) {
  const window = least(windowTokens, modelWindow);
  return { window, prompt: window - Math.min(replyTokens, Math.floor(window / 4)) };
}

/** How many tokens a text is: the measure errs on the high side, as a planner's prompt must never overflow. */
export const FACTOR = { start: 1.2, least: 1, most: 3 };

/**
 * How many real tokens one estimated token is, learned from what the provider counted.
 * @param {{ estimated: number, counted: number | null }} input
 * @param {number} known  the factor so far
 * @returns {number}
 */
export function factorOf({ estimated, counted }, known) {
  if (!counted || !estimated) return known;
  return Math.min(FACTOR.most, Math.max(FACTOR.least, (counted / estimated) * 1.05));
}

/** The minutes an elapsed time holds, whole. */
export const minutesOf = (ms) => Math.max(0, Math.floor(ms / MINUTE));

/** How far a plan is: its tasks in all, those open, and the current one's place among them. */
export function progressOf(node) {
  const at = node.tasks.findIndex((task) => task.status === "current");
  return { total: node.tasks.length, open: openTasks(node).length, place: at + 1 };
}
