// The approval flow's decisions, as plain functions: which choices an approval offers, what an answer means for the
// call (allowed or not, the text the model reads, what is saved and for how long), and whether saved approvals cover
// a call. plugin.mjs asks the host and applies them; store.mjs keeps what is saved.
//
// The texts come from the projects whose behavior they belong to: a rejection and a rejection with feedback from
// Kilo Code (MIT, commit 7c44bcc13dec1b7e04470da33e66284eaa30c6f9, packages/core/src/v1/permission.ts
// `RejectedError`, `CorrectedError`); an expired approval from Unsloth Studio (AGPL-3.0, commit 2453070,
// studio/backend/state/tool_approvals.py `TOOL_APPROVAL_EXPIRED_MESSAGE`). The no-answerer and subagent texts are
// LittleWhale's own.
import { wildcardMatch } from "../permission-rules/rule.mjs";

/** The choices an approval may offer, as `approvalChoices` lists them. */
export const CHOICES = ["once", "always", "reject", "reject-with-feedback", "allow-rest-full"];

/** How long an "always" answer lasts: `once` saves nothing. */
export const SCOPES = ["once", "turn", "environment", "engine"];

/** The durations an answer may name for "always". */
export const LASTS = ["turn", "environment", "engine"];

/** Sent to the model when the user rejects a call (Kilo Code's `RejectedError`). */
export const REJECTED_TEXT = "The user rejected permission to use this specific tool call.";

/**
 * Sent to the model when the user rejects a call and says why (Kilo Code's `CorrectedError`).
 * @param {string} feedback
 * @returns {string}
 */
export function feedbackText(feedback) {
  return `The user rejected permission to use this specific tool call with the following feedback: ${feedback}`;
}

/** Sent to the model when nobody answered the approval in time (Unsloth Studio's `TOOL_APPROVAL_EXPIRED_MESSAGE`). */
export const EXPIRED_TEXT = "This tool call was not run: nobody answered the approval request in time.";

/** Sent to the model when the call needs approval and no client of this run can give it. */
export const NO_ANSWERER_TEXT = "This tool call was not run: it needs the user's approval, and nobody is available to approve it in this run. Do not try it again; do the task another way, or say in your answer what you needed.";

/** Sent to a subagent whose call needs approval when `subagentApprovals` is `reject`. */
export const SUBAGENT_TEXT = "This tool call was not run: it needs the user's approval, and approvals are not asked for subagents in this run. Do the task another way, or report what you needed to the agent that started you.";

/**
 * The choices an approval offers the client: the configured ones, as the answer's `choice` names them, without
 * "always" when the call has nothing to save. `reject-with-feedback` is the `reject` choice with `feedback` allowed.
 * @param {string[]} configured  `approvalChoices`
 * @param {{ always?: string[] } | null} meta  what the asking rule said about the call
 * @returns {{ choices: string[], feedback: boolean }}
 */
export function offeredChoices(configured, meta) {
  const wanted = new Set(configured.filter((choice) => CHOICES.includes(choice)));
  const choices = [];
  if (wanted.has("once")) choices.push("once");
  if (wanted.has("always") && meta?.always?.length) choices.push("always");
  if (wanted.has("allow-rest-full")) choices.push("allow-rest-full");
  if (wanted.has("reject") || wanted.has("reject-with-feedback")) choices.push("reject");
  // A client must always be able to refuse.
  if (!choices.includes("reject")) choices.push("reject");
  return { choices, feedback: wanted.has("reject-with-feedback") };
}

/**
 * @typedef {object} Outcome
 * @property {"allowed-once" | "rejected" | "unavailable" | "cancelled"} outcome  what DeepSeek Harness is told
 * @property {string | null} text  the result the model reads instead of DeepSeek Harness's own, or null to keep it
 * @property {"none" | "once" | "turn" | "environment" | "engine" | "rest"} saves  what the answer saves
 * @property {boolean} plainReject  a rejection without feedback, which may end the turn
 * @property {boolean} cascade  a rejection that rejects the other pending approvals of the session
 */

/**
 * What an answer from the host means for the call.
 * @param {{ outcome: string, choice?: string, feedback?: string, lasts?: string }} reply  the host's reply
 * @param {{ alwaysScope: string, noAnswererBehavior: string, rejectCancelsPending: boolean }} options
 * @returns {Outcome}
 */
export function outcomeOf(reply, options) {
  const none = { saves: "none", plainReject: false, cascade: false };
  if (reply.outcome === "expired") return { outcome: "rejected", text: EXPIRED_TEXT, ...none };
  if (reply.outcome === "unavailable") {
    return options.noAnswererBehavior === "run-ungated" ? { outcome: "allowed-once", text: null, ...none } : { outcome: "unavailable", text: NO_ANSWERER_TEXT, ...none };
  }
  if (reply.outcome !== "answered") return { outcome: "cancelled", text: null, ...none };
  if (reply.choice === "once") return { outcome: "allowed-once", text: null, ...none, saves: "once" };
  if (reply.choice === "always") {
    const lasts = LASTS.includes(reply.lasts) ? reply.lasts : options.alwaysScope;
    return { outcome: "allowed-once", text: null, ...none, saves: lasts };
  }
  if (reply.choice === "allow-rest-full") return { outcome: "allowed-once", text: null, ...none, saves: "rest" };
  const feedback = typeof reply.feedback === "string" ? reply.feedback.trim() : "";
  return {
    outcome: "rejected",
    text: feedback ? feedbackText(feedback) : REJECTED_TEXT,
    saves: "none",
    plainReject: !feedback,
    cascade: options.rejectCancelsPending,
  };
}

/**
 * Whether saved approvals cover every subject a call names under a permission.
 * @param {{ permission: string, pattern: string }[]} saved
 * @param {string} permission
 * @param {string[]} subjects
 * @returns {boolean}
 */
export function covers(saved, permission, subjects) {
  if (!subjects.length) return false;
  return subjects.every((subject) => saved.some((rule) => wildcardMatch(permission, rule.permission) && wildcardMatch(subject, rule.pattern)));
}

/**
 * The approvals an "always" answer saves: one allow per pattern the asking rule offered.
 * @param {string} permission
 * @param {string[]} always
 * @returns {{ permission: string, pattern: string }[]}
 */
export function savedRules(permission, always) {
  return always.map((pattern) => ({ permission, pattern }));
}
