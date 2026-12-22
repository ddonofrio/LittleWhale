// The abnormal-finish rules, as plain functions: whether a finished reply had no usable output, whether a provider's
// content filter stopped it, and what a reply that only thought becomes. An empty reply is asked for again at once:
// no wait helps a reply the model ended on its own, and the wait for a failed request is model-request-retry's.
// plugin.mjs applies them to the runtime's chunk stream and its request errors.
//
// The empty-reply conditions join Kilo Code's replayable condition (packages/opencode/src/kilocode/session/
// processor.ts, `replayable`, MIT, commit 7c44bcc) and DeepSeek Harness's EMPTY_RESPONSE (a `stop` with no content,
// llm-pi-ai/src/stream.ts). Promotion is Unsloth Studio's `_finalize_reasoning_only_cumulative`
// (studio/backend/core/inference/llama_cpp.py, AGPL-3.0, commit 2453070).

/** The values of `reasoningOnlyAnswer`. */
export const REASONING_ONLY = ["accept", "retry", "promote"];

/** DeepSeek Harness's failure code for a reply with no content; this feature gives it to every empty reply. */
export const EMPTY_CODE = "EMPTY_RESPONSE";

/** The failure code this feature gives a reply the provider's content filter stopped. */
export const CONTENT_FILTER_CODE = "CONTENT_FILTER";

/** The error a reply the content filter stopped ends the turn with. Kilo Code's `ContentFilterError` message. */
export const CONTENT_FILTER_TEXT = "The response was blocked by the provider's content filter";

/** The error the turn ends with when empty replies outlast their retries. Kilo Code's `INCOMPLETE_RESPONSE_MESSAGE`. */
export const INCOMPLETE_RESPONSE_TEXT = "The provider repeatedly ended the response before returning usable output.";

/** The failure a reply that only thought becomes under `retry`. LittleWhale's own words. */
export const REASONING_ONLY_TEXT = "The model wrote only its thinking and no answer.";

/** Told to the client when a thought is shown as the answer. LittleWhale's own words. */
export const PROMOTED_NOTICE = "The model answered only inside its thinking; its thinking is shown as the answer.";

/** pi-ai's words for a provider finish reason it does not map, and for a stream with none (llm-pi-ai). */
const UNFINISHED = /^(?:Stream ended without finish_reason|Provider finish_reason: (?!content_filter\b).*)$/;

/** pi-ai's words for a reply the provider's content filter stopped. */
const FILTERED = /finish_reason: content_filter\b/;

/**
 * What a reply wrote, as the plugin counts it from the chunks.
 * @typedef {{ text: string, reasoning: string, calls: number, usage: { inputTokens?: number, outputTokens?: number } | null }} Written
 */

/** Whether a usage report counts any token. */
const hasUsage = (usage) => Boolean(usage) && ((usage.inputTokens ?? 0) > 0 || (usage.outputTokens ?? 0) > 0 || (usage.totalTokens ?? 0) > 0);

/**
 * What a finished reply is.
 * @param {{ kind: string, failure?: { code?: string, message?: string } }} reason  the finish chunk's reason
 * @param {Written} written
 * @returns {"filtered" | "empty" | "reasoning-only" | "ok"}
 */
export function classify(reason, written) {
  const answered = written.text.trim() !== "" || written.calls > 0;
  if (reason?.kind === "error") {
    const failure = reason.failure ?? {};
    if (FILTERED.test(String(failure.message ?? ""))) return "filtered";
    if (failure.code === EMPTY_CODE) return "empty";
    if (UNFINISHED.test(String(failure.message ?? "")) && !answered && (written.reasoning.trim() !== "" || !hasUsage(written.usage))) return "empty";
    return "ok";
  }
  if (reason?.kind === "stop" && !answered && written.reasoning.trim() !== "") return "reasoning-only";
  return "ok";
}

/**
 * The finish reason a reply ends with once this feature has read it, or null to leave it as it is.
 * @param {{ kind: string, failure?: object }} reason
 * @param {"filtered" | "empty" | "reasoning-only" | "ok"} kind  `classify`'s answer
 * @param {string} reasoningOnlyAnswer
 * @returns {{ kind: "error", failure: { message: string, code: string } } | null}
 */
export function rewrittenFinish(reason, kind, reasoningOnlyAnswer) {
  if (kind === "filtered") return { kind: "error", failure: { message: CONTENT_FILTER_TEXT, code: CONTENT_FILTER_CODE } };
  if (kind === "empty" && reason.failure?.code !== EMPTY_CODE) return { kind: "error", failure: { message: String(reason.failure?.message ?? INCOMPLETE_RESPONSE_TEXT), code: EMPTY_CODE } };
  if (kind === "reasoning-only" && reasoningOnlyAnswer === "retry") return { kind: "error", failure: { message: REASONING_ONLY_TEXT, code: EMPTY_CODE } };
  return null;
}

/**
 * What to do with a failed request: the content filter ends the turn, an empty reply is asked for again while
 * retries are left, and anything else is another feature's.
 * @param {{ code?: string }} failure
 * @param {number} retries  empty replies already asked for again in this step
 * @param {number | null} limit  `emptyResponseRetries`; null for no limit
 * @returns {{ kind: "pass" } | { kind: "end" } | { kind: "retry", retry: number } | { kind: "give-up" }}
 */
export function decide(failure, retries, limit) {
  if (failure?.code === CONTENT_FILTER_CODE) return { kind: "end" };
  if (failure?.code !== EMPTY_CODE) return { kind: "pass" };
  return limit === null || retries < limit ? { kind: "retry", retry: retries + 1 } : { kind: "give-up" };
}
