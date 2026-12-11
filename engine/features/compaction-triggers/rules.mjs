// The compaction-triggers feature's rules: the threshold a measurement is compared with, which provider errors say
// the prompt did not fit the window, the target a drop aims for after one, the size of a request in bytes, and the
// note after a thought the window cut. Pure functions.
//
// The overflow patterns and exclusions are ported from Unsloth Studio (AGPL-3.0, commit 2453070),
// studio/backend/core/inference/cloud_compaction.py `_OVERFLOW_PATTERNS`, `_OVERFLOW_EXCLUSIONS`, and
// `is_context_overflow_error`; the note from studio/backend/core/inference/cut_thought.py `note`.

/** The code DeepSeek Harness's adapters give a provider's context-overflow error. */
export const DSH_OVERFLOW_CODE = "CONTEXT_WINDOW_EXCEEDED";

/** The code of the turn error after the overflow retries ran out (g2-context F2). */
export const OVERFLOW_ERROR_CODE = "CONTEXT_OVERFLOW";

/** The code of the turn error when a model switch could not compact for the new model (DeepSeek Harness). */
export const MODEL_SWITCH_ERROR_CODE = "MODEL_SWITCH_COMPACTION_FAILED";

/** After an overflow with no counts in the error, a drop keeps this share of the prompt (Unsloth Studio). */
export const OVERFLOW_KEEP_RATIO = 0.6;

/** Unsloth Studio's provider overflow patterns (cloud_compaction.py). */
export const OVERFLOW_PATTERNS = [
  /prompt is too long/i,
  /input is too long for (?:the )?(?:requested|selected) model/i,
  /exceeds the context window/i,
  /exceeded this model context window limit/i,
  /exceeds (?:the )?(?:model'?s )?maximum context length/i,
  /maximum context length is \d+ tokens/i,
  /input token count.*exceeds the maximum/i,
  /number of input tokens exceeds maximum length/i,
  /tokens in request more than max tokens allowed/i,
  /maximum prompt length is \d+/i,
  /reduce the length of the messages/i,
  /exceeds (?:the )?maximum allowed input length/i,
  /is longer than the model'?s context length/i,
  /exceeds the available context size/i,
  /greater than the context length/i,
  /context window exceeds limit/i,
  /context window exceeded/i,
  /exceeded model token limit/i,
  /context[_ ]length[_ ]exceeded/i,
  /context length is only \d+ tokens/i,
  /input length.*exceeds.*context length/i,
  /prompt (?:too long|exceeds max length)/i,
  /too large for model with \d+ maximum context length/i,
  /but the configured context size is/i,
  /model_context_window_exceeded/i,
  /token limit exceeded/i,
  /request_too_large/i,
];

/** Throttles and output-cap complaints share wording with overflow; compacting cannot fix them (Unsloth Studio). */
export const OVERFLOW_EXCLUSIONS = [/rate limit/i, /too many requests/i, /max[_ ]tokens must be less than/i, /please wait/i];

/**
 * Whether a failed request says the prompt did not fit the window: DeepSeek Harness's code, or Unsloth Studio's
 * patterns, never a 429 or a throttle.
 * @param {{ code?: string, message?: string, status?: number }} failure
 * @returns {boolean}
 */
export function isOverflow(failure) {
  const message = String(failure?.message ?? "");
  if (failure?.status === 429 || failure?.code === "RATE_LIMITED") return false;
  if (OVERFLOW_EXCLUSIONS.some((pattern) => pattern.test(message))) return false;
  if (failure?.code === DSH_OVERFLOW_CODE) return true;
  return OVERFLOW_PATTERNS.some((pattern) => pattern.test(message));
}

/**
 * The threshold a measurement is compared with: a share of the window, never above the prompt budget.
 * @param {{ window: number, budget: number }} limits
 * @param {number} thresholdPercent
 * @returns {number}
 */
export function thresholdOf({ window, budget }, thresholdPercent) {
  return Math.min(Math.floor((window * thresholdPercent) / 100), budget);
}

/**
 * The tokens a drop aims for after an overflow: half the refused prompt when the error names its counts, else the
 * keep ratio of the measurement (Unsloth Studio).
 * @param {string} message  the provider's error
 * @param {number} measured
 * @returns {number}
 */
export function refitTarget(message, measured) {
  const counts = String(message ?? "").match(/\d+\s*tokens/gi) ?? [];
  return Math.max(1, Math.floor(measured * (counts.length >= 2 ? 0.5 : OVERFLOW_KEEP_RATIO)));
}

/**
 * The size of a request in bytes, as its messages and tools serialize.
 * @param {{ messages: object[], tools?: object[] }} request
 * @returns {number}
 */
export function requestBytes({ messages, tools = [] }) {
  return Buffer.byteLength(JSON.stringify({ messages, tools }), "utf8");
}

/**
 * The note after a thought the window cut: Unsloth Studio's `note` (cut_thought.py).
 * @param {boolean} searchable  whether the conversation archive can find the thought (knowledge_search's conversation scope)
 * @param {string | null} transcriptPath  where the transcript is, when one is kept
 * @returns {string}
 */
export function cutThoughtNote(searchable, transcriptPath) {
  const where = [];
  if (searchable) where.push('re-check via knowledge_search (scope "conversation")');
  if (transcriptPath) where.push(`read the transcript at ${transcriptPath}`);
  if (!where.length) return "The previous model stopped thinking before it answered. Continue the work and answer the user's request.";
  return `The previous model stopped thinking, so ${where.join(" or ")} and continue work.`;
}
