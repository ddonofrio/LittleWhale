// The scheduling feature's rules, as plain functions and texts: when a new schedule first fires and what clamps
// apply (Kilo Code's minimum and horizon), which occurrences a schedule owes after the engine was down
// (`missedOccurrences`), which are kept while one waits to be delivered, the message a firing puts in the session,
// and the tools an unattended run keeps. A recurrence is read by DeepSeek Harness's RRULE parser, which the host
// passes in; nothing here reads a clock, a file, or a session. Texts from Kilo Code (MIT, commit 7c44bcc) and
// DeepSeek Harness (MIT) keep their source in a comment.

/** The values of `missedOccurrences`. */
export const MISSED = ["skip", "latest", "all"];

/** The values of `unattendedTools`. */
export const UNATTENDED_TOOLS = ["all", "read-only-web-mcp"];

/** The shortest time between two occurrences of a recurring schedule (DeepSeek Harness's `MIN_EVERY_INTERVAL_SECONDS`, Kilo Code's cron `MIN_INTERVAL_MS`). */
export const MIN_INTERVAL_SECONDS = 60;

/** The most missed occurrences counted for one schedule; a longer backlog delivers its latest ones. */
export const MAX_BACKLOG = 100;

/** The runs a schedule keeps in its history. */
export const HISTORY = 20;

/** The tools an unattended run keeps under `read-only-web-mcp` (Unsloth Studio's scheduled runs: web search and MCP). */
export const WEB_TOOLS = ["web_search", "web_fetch"];

/** Why ask_user_question is refused in an unattended run. */
export const NO_USER_TEXT = "No user is present: this turn was started by a schedule. Continue without asking, and say in your answer what you would have asked.";

/**
 * Why a tool is refused in an unattended run under `read-only-web-mcp`.
 * @param {string} tool
 * @returns {string}
 */
export function unattendedToolText(tool) {
  return `${tool} was refused: a scheduled run may only use web search and MCP tools.`;
}

/**
 * Whether a tool stays in an unattended run under `read-only-web-mcp`.
 * @param {string} tool
 * @returns {boolean}
 */
export function keptUnattended(tool) {
  return WEB_TOOLS.includes(tool) || tool.startsWith("mcp__");
}

/**
 * A model-facing error of the schedule tools, with DeepSeek Harness's codes (packages/schedule/schedule) and Kilo
 * Code's limit (`TooMany`).
 * @param {string} code
 * @param {string} message
 * @returns {{ error: { code: string, message: string } }}
 */
export function scheduleError(code, message) {
  return { error: { code, message } };
}

/**
 * Kilo Code's clamp notices (packages/opencode/src/kilocode/wakeup/schema.ts `clampNotice`), with the limits of the
 * harness's options.
 */
export const clampText = {
  raised: (seconds) => `The requested time is under the ${seconds}-second minimum and was raised to it.`,
  pulledBack: (days) => `The requested time is beyond the ${days}-day horizon and was pulled back to it.`,
};

/**
 * When a new schedule first fires, with the clamps Kilo Code applies to a one-time wakeup: earlier than the minimum
 * is raised to it, later than the horizon is pulled back to it. A recurring schedule ends at the horizon, and two of
 * its occurrences may not be closer than the minimum interval.
 * @param {{ next: (after: number) => string | undefined }} rule  a parsed RRULE
 * @param {{ now: number, minSeconds: number, horizonDays: number | null }} limits
 * @returns {{ at: number, oneShot: boolean, endsAt: number | null, notice: string | null } | { error: { code: string, message: string } }}
 */
export function firstFiring(rule, { now, minSeconds, horizonDays }) {
  const first = rule.next(now);
  if (first === undefined) return scheduleError("not_future", "The rule has no occurrence after now.");
  const at = Date.parse(first);
  const second = rule.next(at);
  const horizon = horizonDays === null ? null : now + horizonDays * 86_400_000;
  if (second === undefined) {
    if (at < now + minSeconds * 1000) return { at: now + minSeconds * 1000, oneShot: true, endsAt: null, notice: clampText.raised(minSeconds) };
    if (horizon !== null && at > horizon) return { at: horizon, oneShot: true, endsAt: null, notice: clampText.pulledBack(horizonDays) };
    return { at, oneShot: true, endsAt: null, notice: null };
  }
  const interval = Math.max(MIN_INTERVAL_SECONDS, minSeconds);
  if (Date.parse(second) - at < interval * 1000) return scheduleError("frequency_too_high", `Occurrences must be at least ${interval} seconds apart.`);
  if (horizon !== null && at > horizon) return scheduleError("not_future", `The rule has no occurrence within the ${horizonDays}-day horizon.`);
  return { at, oneShot: false, endsAt: horizon, notice: null };
}

/**
 * The occurrences of a schedule that came due while nobody could deliver them, from its next one (at or before
 * now), by the `missedOccurrences` policy; and its next occurrence after now. A one-time schedule always fires once,
 * as Kilo Code fires an overdue wakeup at start.
 * @param {{ next: (after: number) => string | undefined } | null} rule  null for a one-time schedule
 * @param {{ from: number, now: number, policy: string, endsAt: number | null }} input
 * @returns {{ due: number[], next: number | null }}
 */
export function missedOccurrences(rule, { from, now, policy, endsAt }) {
  if (!rule) return { due: [from], next: null };
  const passed = [];
  let at = from;
  while (at <= now && (endsAt === null || at <= endsAt)) {
    passed.push(at);
    if (passed.length > MAX_BACKLOG) passed.shift();
    const next = rule.next(at);
    if (next === undefined) {
      at = null;
      break;
    }
    at = Date.parse(next);
  }
  const next = at !== null && (endsAt === null || at <= endsAt) ? at : null;
  if (policy === "all") return { due: passed, next };
  if (policy === "latest") return { due: passed.slice(-1), next };
  return { due: [], next };
}

/**
 * The occurrences a schedule keeps waiting when one more comes due before the earlier could be delivered: `latest`
 * keeps the newest, `all` keeps each, `skip` keeps the first and skips the rest.
 * @param {number[]} due
 * @param {number} at
 * @param {string} policy
 * @returns {number[]}
 */
export function queueOccurrence(due, at, policy) {
  if (policy === "all") return [...due, at].slice(-MAX_BACKLOG);
  if (policy === "skip") return due.length ? due : [at];
  return [at];
}

/**
 * The message a firing puts in its session: Kilo Code's wakeup and cron texts (packages/opencode/src/kilocode/
 * wakeup/resume.ts `text`) with `unattendedNotice`, else the prompt as DeepSeek Harness delivers it.
 * @param {{ id: string, prompt: string, oneShot: boolean }} schedule
 * @param {number} at  the occurrence
 * @param {boolean} notice
 * @returns {string}
 */
export function firingText(schedule, at, notice) {
  if (!notice) return schedule.prompt;
  const due = new Date(at).toISOString();
  return schedule.oneShot
    ? `[scheduled wakeup] ${schedule.prompt}\n\n(No user is present. You scheduled this wakeup yourself as ${schedule.id}, due ${due}.)`
    : `[scheduled cron task] ${schedule.prompt}\n\n(No user is present. You scheduled this recurring task yourself as ${schedule.id}, due ${due}.)`;
}
