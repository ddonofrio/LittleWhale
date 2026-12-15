// The retry rule: what to do with one failed model request, as a plain function of the failure, how many retries
// this model already had in this step, whether the answer had already written something, and the options. It says
// retry (after how long), pass the failure on (a context overflow, which compaction owns), or give up; giving up
// hands the request to the agent's next model when there is one. plugin.mjs applies it.
//
// The message patterns are ported from Kilo Code, packages/opencode/src/session/retry.ts
// (RETRYABLE_MESSAGE_PATTERNS), commit 7c44bcc13dec1b7e04470da33e66284eaa30c6f9, MIT.
//
// Whether a provider says it is not serving now is the offline-wait feature's rule (notServing), so that one
// definition decides both what is waited for and what is retried.
import { notServing } from "../offline-wait/rule.mjs";

/** DeepSeek Harness's failure codes that a retry may cure: llm/src/retry-policy.ts (DEFAULT_RETRYABLE_CODES) and its idle time-out. */
export const RETRYABLE_CODES = ["EMPTY_RESPONSE", "RATE_LIMIT", "SERVER", "TIMEOUT", "TRANSPORT", "STREAM_IDLE_TIMEOUT", "STREAM_CLOSED"];

/** Failure codes no retry cures: a refused key, a spent quota. */
export const NEVER_CODES = ["AUTH", "QUOTA", "QUOTA_EXCEEDED", "MISSING_CREDENTIAL"];

/** The code DeepSeek Harness gives a prompt longer than the model's window; the compaction features own it. */
export const OVERFLOW_CODE = "CONTEXT_WINDOW_EXCEEDED";

/** Messages that mark a failure as transient, whatever its code (Kilo Code's patterns). */
export const RETRYABLE_MESSAGE_PATTERNS = [
  /\b(?:429|500|502|503|504|524)\b/i,
  /rate increased too quickly|rate limit|rate-limit|rate_limit|too many requests/i,
  /overloaded|service unavailable|service_unavailable|service-unavailable|internal error|internal_error|internal server error|server error|server_error|server-error|provider returned error|provider_returned_error|provider-returned-error/i,
  /terminated|fetch failed|failed to fetch|network[-_\s]error|upstream connect|connection error|connection refused|connection lost|socket connection was closed|socket hang up|reset before headers|getaddrinfo|enotfound|eai_again|econnrefused|econnreset|etimedout/i,
  /^timeout$|\b(?:request|response|connection|network|stream|read) (?:timeout|timed out|time out)\b/i,
  /try your request again|retry your request|resource exhausted|resource_exhausted/i,
  /\btry again (?:later|in\b)|\b(?:currently|temporarily) at capacity\b/i,
];

/** DeepSeek Harness's fixed retry of an HTTP 400 (llm-retry, HTTP_BAD_REQUEST_RETRY_POLICY): two retries, one second apart. */
export const BAD_REQUEST_RETRIES = 2;
export const BAD_REQUEST_DELAY_MS = 1_000;

/** The delay OpenAI-style providers write in a rate-limit message: "Please try again in 2s", "in 1m30s", "in 120ms". */
const MESSAGE_DELAY = /try again in (?:(\d+)m)?(\d+(?:\.\d+)?)(ms|s)\b/i;

/**
 * The wait a provider asked for: DeepSeek Harness's `providerRetryAfterMs` when its adapter read a `Retry-After`
 * header, else the delay the provider's message names. The pi-ai adapter does not read `Retry-After`, so on its
 * routes the message is the only source.
 * @param {{ message?: string, providerRetryAfterMs?: number }} failure
 * @returns {number | null}  milliseconds
 */
export function askedDelayMs(failure = {}) {
  if (Number.isFinite(failure.providerRetryAfterMs) && failure.providerRetryAfterMs > 0) return failure.providerRetryAfterMs;
  const match = MESSAGE_DELAY.exec(String(failure.message ?? ""));
  if (!match) return null;
  const amount = Number(match[2]) * (match[3].toLowerCase() === "ms" ? 1 : 1000) + Number(match[1] ?? 0) * 60_000;
  return amount > 0 ? Math.round(amount) : null;
}

/**
 * The kind of a failure. One that says the provider is not serving now (offline-wait's `notServing`) is transient,
 * even as an HTTP 400.
 * @param {{ code?: string, status?: number, message?: string }} failure  DeepSeek Harness's LlmFailure
 * @returns {"overflow" | "never" | "bad-request" | "transient" | "other"}
 */
export function failureKind(failure = {}) {
  const code = String(failure.code ?? "");
  const message = String(failure.message ?? "");
  if (code === OVERFLOW_CODE) return "overflow";
  if (NEVER_CODES.includes(code) || failure.status === 401 || failure.status === 403) return "never";
  // A provider that is stopping, starting, or has no model loaded: a retry cures it, whatever the status says.
  if (notServing(failure)) return "transient";
  if (failure.status === 400 || (code === "INVALID_REQUEST" && /^(?:HTTP\s+)?400\b/.test(message))) return "bad-request";
  if (RETRYABLE_CODES.includes(code) || failure.status === 429 || (failure.status ?? 0) >= 500) return "transient";
  if (RETRYABLE_MESSAGE_PATTERNS.some((pattern) => pattern.test(message))) return "transient";
  return "other";
}

/**
 * The wait before retry number `retry` (1 for the first): `initial · 2^(retry-1)`, at most `max`, times a symmetric
 * jitter of `jitter` around one, and at most `max` again (DeepSeek Harness's llm-retry `localDelay`).
 * @param {number} retry
 * @param {{ initialMs: number, maxMs: number, jitter: number }} backoff  `jitter` as a ratio, 0.1 for 10%
 * @param {number} random  a sample in [0, 1]
 * @returns {number}
 */
export function backoffDelay(retry, { initialMs, maxMs, jitter }, random) {
  const exponential = Math.min(initialMs * 2 ** Math.min(retry - 1, 1024), maxMs);
  return Math.round(Math.min(exponential * (1 - jitter + 2 * jitter * random), maxMs));
}

/**
 * The options of the rule, as the feature's options give them.
 * @typedef {object} RetryOptions
 * @property {number | null} modelRetries  retries per model per step; null for no limit
 * @property {number} retryInitialDelayMs
 * @property {number} retryMaxDelayMs
 * @property {number | null} retryAfterMaxMs  the longest `Retry-After` honored; null for no limit
 * @property {boolean} retryBadRequest
 * @property {boolean} retryAfterOutput
 * @property {number} retryJitter  percent
 */

/**
 * What to do with one failed request.
 * @param {object} input
 * @param {{ code?: string, status?: number, message?: string, providerRetryAfterMs?: number }} input.failure
 * @param {number} input.retries  retries this model already had in this step, of the same kind (bad requests counted apart)
 * @param {boolean} input.wroteOutput  whether the failed answer had already streamed text or a tool call
 * @param {RetryOptions} input.options
 * @param {number} [input.random]
 * @returns {{ kind: "retry", delayMs: number } | { kind: "pass" } | { kind: "give-up", reason: string }}
 */
export function decide({ failure, retries, wroteOutput, options, random = Math.random() }) {
  const kind = failureKind(failure);
  if (kind === "overflow") return { kind: "pass" };
  if (kind === "never") return { kind: "give-up", reason: "the provider refused the request in a way no retry cures" };
  if (wroteOutput && !options.retryAfterOutput) return { kind: "give-up", reason: "Response interrupted after output" };
  if (kind === "bad-request") {
    if (!options.retryBadRequest) return { kind: "give-up", reason: "the provider refused the request as invalid (HTTP 400)" };
    if (retries >= BAD_REQUEST_RETRIES) return { kind: "give-up", reason: `HTTP 400 was retried ${BAD_REQUEST_RETRIES} times` };
    return { kind: "retry", delayMs: BAD_REQUEST_DELAY_MS };
  }
  if (kind !== "transient") return { kind: "give-up", reason: "the failure is not one a retry cures" };
  if (options.modelRetries !== null && retries >= options.modelRetries) {
    return { kind: "give-up", reason: options.modelRetries === 0 ? "retries are off" : `the request was retried ${options.modelRetries} times` };
  }
  const asked = askedDelayMs(failure);
  if (asked !== null) {
    if (options.retryAfterMaxMs !== null && asked > options.retryAfterMaxMs) {
      return { kind: "give-up", reason: `the provider asked to wait ${asked} ms, longer than ${options.retryAfterMaxMs} ms` };
    }
    return { kind: "retry", delayMs: asked };
  }
  const delayMs = backoffDelay(retries + 1, { initialMs: options.retryInitialDelayMs, maxMs: options.retryMaxDelayMs, jitter: options.retryJitter / 100 }, random);
  return { kind: "retry", delayMs };
}

/**
 * Whether a stream chunk writes output a retry would throw away: text or a tool call (Kilo Code counts these, not
 * reasoning).
 * @param {{ type?: string }} chunk  a DeepSeek Harness stream chunk
 * @returns {boolean}
 */
export function writesOutput(chunk) {
  return chunk?.type === "text-delta" || chunk?.type === "tool-call-delta" || chunk?.type === "tool-call";
}

/**
 * The model that takes over when the one at `index` gives up, or null when it was the last.
 * @template T
 * @param {T[]} models
 * @param {number} index
 * @returns {T | null}
 */
export function nextModel(models, index) {
  return index >= 0 && index + 1 < models.length ? models[index + 1] : null;
}

/**
 * The notice the client gets when another model takes over.
 * @param {{ provider: string, model: string }} from
 * @param {{ provider: string, model: string }} to
 * @param {string} reason
 * @returns {string}
 */
export function failoverText(from, to, reason) {
  return `${from.model} failed (${reason}); ${to.model} takes over.`;
}
