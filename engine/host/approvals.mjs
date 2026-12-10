// Approvals as the host shows and takes them (api.md, "Interactions"): the fields of an approval interaction, the
// check of a client's answer against what the approval offered, and the outcome each answer closes it with. Pure
// functions; host/node.mjs holds the interactions and their timers. An approval comes from the runtime in one of two
// ways: the approval-flow feature asks over the bridge (`approval`), with its choices, what an "always" answer saves,
// and when it expires; without that feature, DeepSeek Harness's own approval request offers allowing once or
// rejecting, and never expires.

/** The choices an approval from DeepSeek Harness's own channel offers: it can only allow once or reject. */
export const SDK_CHOICES = ["once", "reject"];

/** What DeepSeek Harness's own channel is told for each of its choices. */
export const SDK_OUTCOMES = { once: "allowed-once", reject: "rejected" };

/** The durations an answer may give "always". */
export const ANSWER_LASTS = ["turn", "environment", "engine"];

/**
 * When an approval expires, as an ISO time, or null when it never does.
 * @param {number} now  milliseconds since the epoch
 * @param {number | null | undefined} seconds
 * @returns {string | null}
 */
export function expiresAt(now, seconds) {
  return Number.isFinite(seconds) && seconds > 0 ? new Date(now + seconds * 1000).toISOString() : null;
}

/**
 * The fields of an approval interaction the approval-flow feature asked for, as the client receives them.
 * @param {Record<string, any>} params  the bridge request's parameters
 * @param {string | null} expires
 * @returns {Record<string, unknown>}
 */
export function approvalFields(params, expires) {
  return {
    session: params.session ?? null,
    parent: params.parent ?? null,
    agent: params.agent ?? null,
    tool: params.tool ?? null,
    call: params.call ?? null,
    reason: params.reason ?? null,
    permission: params.permission ?? null,
    patterns: Array.isArray(params.patterns) ? [...params.patterns] : [],
    always: Array.isArray(params.always) ? [...params.always] : [],
    lasts: params.lasts ?? null,
    choices: Array.isArray(params.choices) ? [...params.choices] : [...SDK_CHOICES],
    feedback: params.feedback === true,
    expiresAt: expires,
  };
}

/**
 * What is wrong with an answer to an approval, or null when it fits what the approval offered.
 * @param {{ choices: string[], feedback: boolean }} offer
 * @param {unknown} response
 * @returns {string | null}
 */
export function approvalAnswerProblem(offer, response) {
  const choice = response?.choice;
  if (!offer.choices.includes(choice)) return `An approval is answered with a choice: ${offer.choices.join(", ")}.`;
  if (response.feedback !== undefined) {
    if (choice !== "reject" || !offer.feedback) return "Only a rejection may carry feedback, and only when the approval offers it (`feedback: true`).";
    if (typeof response.feedback !== "string") return "feedback must be a string.";
  }
  if (response.lasts !== undefined && (choice !== "always" || !ANSWER_LASTS.includes(response.lasts))) {
    return `Only an "always" answer may say how long it lasts, as one of ${ANSWER_LASTS.join(", ")}.`;
  }
  return null;
}

/**
 * The outcome an answered approval closes with.
 * @param {string} choice
 * @returns {"allowed" | "rejected"}
 */
export function answeredOutcome(choice) {
  return choice === "reject" ? "rejected" : "allowed";
}
