// The rules of the reminders feature: the moments a reminder may name, which of an agent's rules are due at a
// moment, the text they put before the model, when a context is over a share of its window, and when a call
// failed. Plain functions of values; plugin.mjs applies them in the runtime. It holds no text of its own: every
// text a model reads here is a rule's, written by whoever set the option.

/**
 * One reminder, as the option holds it.
 * @typedef {{ when: string, text: string, tool: string, percent: number }} Reminder
 */

/**
 * The moments a reminder may name: the start of the agent's session; after a call that did not fail, and after a
 * call that failed (of `tool`, or of every tool when it is empty); when the step limit warns that steps are few;
 * and at the first call after which the context is over `percent` of the window.
 */
export const WHEN = ["session-start", "after-tool", "after-tool-error", "steps-left", "context-over"];

/** The moments that follow a call, whose rules name the tool they follow. */
const AFTER_CALL = new Set(["after-tool", "after-tool-error"]);

/**
 * The rules due at a moment, in their order. After a call, a rule takes the calls of its tool, or every call when
 * its tool is empty.
 * @param {Reminder[]} rules
 * @param {string} when  one of WHEN
 * @param {{ tool?: string }} [call]  the call a moment of AFTER_CALL follows
 * @returns {Reminder[]}
 */
export function rulesAt(rules, when, { tool } = {}) {
  return (rules ?? []).filter((rule) => rule.when === when && (!AFTER_CALL.has(when) || !rule.tool || rule.tool === tool));
}

/**
 * The text a set of rules puts before the model: their texts, trimmed, joined by a blank line; empty when none
 * has a text.
 * @param {Reminder[]} rules
 * @returns {string}
 */
export function reminderText(rules) {
  return rules.map((rule) => (rule.text ?? "").trim()).filter(Boolean).join("\n\n");
}

/**
 * Whether a context is past a share of its window. A window that is not known is never past.
 * @param {{ measured: number, window: number | null, percent: number }} input
 * @returns {boolean}
 */
export function overShare({ measured, window, percent }) {
  if (window === null || window === undefined || !(window > 0)) return false;
  return measured > (window * percent) / 100;
}

/**
 * Whether a call failed: its result is marked as an error.
 * @param {{ isError?: boolean } | undefined} result
 * @returns {boolean}
 */
export function isFailed(result) {
  return result?.isError === true;
}
