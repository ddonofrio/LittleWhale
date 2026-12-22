// The smart-planner feature's rules: when an agent's planner is called, what happens to an agent's final answer, and
// which part of its chat fits a planner's window. Plain functions of values; the options' names are feature.mjs's.
// They call no model and change no plan.
import { currentTask, openTasks } from "./tree.mjs";

const MINUTE = 60_000;

/** The least of two limits, where null is no limit. */
const least = (a, b) => (a === null ? b : b === null ? a : Math.min(a, b));

/**
 * After how many minutes an agent's planner looks again: what it named, else the options' base after a review that
 * corrected something, and twice the time before after one that changed nothing. Never more than the longest.
 * @param {{ named: number | null, idle: boolean, last: number | null }} input  `named`: the minutes the planner named;
 *   `idle`: whether the review told the agent nothing and left the plan as it was; `last`: the minutes the review
 *   before it had set, null when there was none
 * @param {{ reviewAfterMinutes: number, longestMinutes: number | null }} options
 * @returns {number}
 */
export function nextLook({ named, idle, last }, { reviewAfterMinutes, longestMinutes }) {
  const own = idle ? Math.max(reviewAfterMinutes, 2 * (last ?? reviewAfterMinutes)) : reviewAfterMinutes;
  return least(named ?? own, longestMinutes);
}

/** The most tool calls between two tries of a review that failed, after 1, 2, 4… */
const CALLS_BETWEEN_TRIES = 10;

/** Characters of a text kept as a line, such as a task's outcome in the plan. */
export const LINE_CHARS = 240;

/** A text as one line: its whitespace joined, and what is past a line's length left out. */
export function oneLine(text) {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length > LINE_CHARS ? `${line.slice(0, LINE_CHARS)}…` : line;
}

/**
 * Whether an agent has done enough of the work in hand for its planner to start: it has worked the minutes, or made
 * more tool calls than the option says, whichever comes first. Until then it works as an agent without one.
 * @param {{ worked: number, calls: number }} work  the time it has worked on it, in milliseconds, and its calls on it
 * @param {{ startsAfterMinutes: number | null, startsAfterCalls: number | null }} options  null leaves one out
 * @returns {boolean}
 */
export const plannerStarts = ({ worked, calls }, { startsAfterMinutes, startsAfterCalls }) => (startsAfterMinutes !== null && worked >= startsAfterMinutes * MINUTE) || (startsAfterCalls !== null && calls > startsAfterCalls);

/**
 * Whether an agent's final answer is judged by its planner. One that goes to the person always is, from the first
 * minute: it is all they read, and they may be away for hours. One that goes to the agent that asked for the work is
 * read at once, by one that may launch again, so it is judged only once the planner has started.
 * @param {{ planned: boolean, parent: string | null }} input  `planned`: whether its planner has started; `parent`: the
 *   agent that asked for the work, null for the person
 * @returns {boolean}
 */
export const answerJudged = ({ planned, parent }) => planned || parent === null;

/**
 * Whether what an agent is asked starts a new piece of work: the first thing it is asked, or the first after its last
 * answer was delivered. Whatever it is asked before that belongs to the work in hand.
 * @param {import("./tree.mjs").PlanNode} node  before the request
 * @returns {boolean}
 */
export const startsWork = (node) => !node.requests.length || node.closed !== null;

/**
 * Why an agent's planner is called before its next step, or null when it is not yet time. Nothing is due while the
 * agent has done nothing since the last review.
 * @param {object} input
 * @param {import("./tree.mjs").PlanNode} input.node
 * @param {{ looked: boolean, calls: number, since: number, taskCalls: number, corrections: number, spoke: boolean, failures: number }} input.work
 *   whether its planner has looked at this work; the agent's calls and the time since the last review; its calls on
 *   the current task since the planner was last asked whether to split it; the corrections since then; whether the
 *   user wrote to it since; the reviews in a row that failed
 * @param {number} input.now
 * @param {object} input.options
 * @returns {{ why: "start" | "minutes" | "message" | "large" | "corrected", split: boolean } | null}
 *   `split`: the planner is asked whether the work has to be split
 */
export function reviewDue({ node, work, now, options }) {
  if (!work.calls) return null;
  // After reviews that failed it is tried again at the next step, then ever later, so a planner that is away does not
  // hold up every step of the work.
  if (work.failures > 0 && work.calls < Math.min(2 ** (work.failures - 1), CALLS_BETWEEN_TRIES)) return null;
  if (!work.looked) return { why: "start", split: false };
  if (options.callsBeforeSplit !== null && currentTask(node) && work.taskCalls >= options.callsBeforeSplit) return { why: "large", split: true };
  if (options.correctionsBeforeSplit !== null && work.corrections >= options.correctionsBeforeSplit) return { why: "corrected", split: true };
  if (work.spoke) return { why: "message", split: false };
  return now - work.since >= (node.review.minutes ?? options.reviewAfterMinutes) * MINUTE ? { why: "minutes", split: false } : null;
}

/**
 * What happens to an agent's final answer before it reaches its parent.
 *
 * - `pass`: it goes as it is. It is not judged (`answerJudged`), or the agent only talked: it ran nothing in this piece of
 *   work, has nothing open, and asks nothing.
 * - `refuse`: the harness sends it back by rule, without asking a model.
 * - `review`: its planner decides.
 * - `stuck`: it answered this many times in a row without doing anything between; the answer goes through as it is.
 *
 * An answer the output limit cut is no delivery: the agent is told to go on. An agent that ran nothing in this turn
 * but has open tasks may only have answered a question, so its planner reads what it was. One that asks something
 * before it did anything may be putting off work it could start on, so its planner reads that too. One that was told
 * to give back what it cannot finish may answer with tasks open, so no rule refuses that.
 * @param {{ judged: boolean, worked: boolean, acted: boolean, open: number, refusals: number, held: number, cut: boolean, asks: boolean, warned?: boolean }} input
 *   `worked`: whether it ran a tool in this piece of work, `acted`: in this turn; `refusals`: answers
 *   refused by rule since a task last ended or the planner last judged one; `held`: answers in a row sent back with no
 *   tool call between them; `warned`: whether it was told, after a compaction, to give back what it cannot finish
 * @param {{ ruleRefusals: number, stuckAnswers: number }} options
 * @returns {"pass" | "refuse" | "review" | "stuck"}
 */
export function gateOf({ judged, worked, acted, open, refusals, held, cut, asks, warned = false }, { ruleRefusals, stuckAnswers }) {
  if (!judged) return "pass";
  if (!worked && !open) return asks && !cut && held < stuckAnswers ? "review" : "pass";
  if (held >= stuckAnswers) return "stuck";
  if (cut) return "refuse";
  if (open && acted && !warned && refusals < ruleRefusals) return "refuse";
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

/**
 * Characters of a review's thoughts its record keeps, its requests together. An agent's own thoughts are kept whole in
 * its session and cut at 20 000 characters a text in a run's trace; a planner's go in a record of the log, so one bound
 * holds for both, below the trace's. It is about 4000 tokens, more than a review usually thinks, and keeps a night of
 * ten hours with thirty reviews an hour under 5 MB.
 */
export const THOUGHT_CHARS = 16_000;

/**
 * The thoughts of a review with those of one more request, cut where the room ends.
 * @param {string[]} kept  one text for each request that thought
 * @param {string} text
 * @returns {string[]}
 */
export function withThought(kept, text) {
  const thought = text.trim();
  if (!thought) return kept;
  const room = Math.max(0, THOUGHT_CHARS - kept.reduce((sum, item) => sum + item.length, 0));
  return [...kept, thought.length > room ? `${thought.slice(0, room)}… [${thought.length - room} more characters not kept]` : thought];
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

/** How often something happened, in words. */
export const timesText = (count) => ({ 1: "once", 2: "twice" })[count] ?? `${count} times`;

/** The minutes an elapsed time holds, whole. */
export const minutesOf = (ms) => Math.max(0, Math.floor(ms / MINUTE));

/** How far a plan is: its tasks in all, those open, and the current one's place among them. */
export function progressOf(node) {
  const at = node.tasks.findIndex((task) => task.status === "current");
  return { total: node.tasks.length, open: openTasks(node).length, place: at + 1 };
}
