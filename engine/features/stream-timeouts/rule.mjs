// The stream-timeouts rule: the gateway's two time-outs from the options, and what to do with a stalled answer, as
// plain functions. The gateway ends a request that sends no first byte within `firstTokenTimeout`, and an answer
// that goes silent for `stallTimeout` once it started; a stall is retried `stallRetries` times. plugin.mjs applies
// the retries; compile hands the time-outs to the gateway.

/** What the gateway writes when an answer went silent (gateway/errors.mjs, `idleTimeout`). */
export const STALL_MESSAGE = /The provider's answer stopped for more than \d+ ms/;

/** What the gateway writes when an answer never started (gateway/errors.mjs, `firstByteTimeout`). */
export const FIRST_BYTE_MESSAGE = /The provider did not start answering within \d+ ms/;

/**
 * The gateway's time-outs, in milliseconds, from the options in seconds; null for no limit.
 * @param {{ firstTokenTimeout: number | null, stallTimeout: number | null }} options
 * @returns {{ firstByteTimeoutMs: number | null, idleTimeoutMs: number | null }}
 */
export function gatewayTimeouts({ firstTokenTimeout, stallTimeout }) {
  return {
    firstByteTimeoutMs: firstTokenTimeout === null ? null : firstTokenTimeout * 1000,
    idleTimeoutMs: stallTimeout === null ? null : stallTimeout * 1000,
  };
}

/**
 * Whether a failure is an answer that went silent: the gateway's stall, or the runtime adapter's own idle time-out.
 * @param {{ code?: string, message?: string }} failure
 * @returns {boolean}
 */
export function isStall(failure = {}) {
  return failure.code === "STREAM_IDLE_TIMEOUT" || STALL_MESSAGE.test(String(failure.message ?? ""));
}

/**
 * Whether a failure is an answer that never started within the first-token time-out.
 * @param {{ message?: string }} failure
 * @returns {boolean}
 */
export function isFirstTokenTimeout(failure = {}) {
  return FIRST_BYTE_MESSAGE.test(String(failure.message ?? ""));
}

/**
 * What to do with a stall: retry it, or give up once `stallRetries` stalls of this step were retried.
 * @param {{ retries: number, stallRetries: number | null }} input
 * @returns {{ kind: "retry" } | { kind: "give-up", reason: string }}
 */
export function decideStall({ retries, stallRetries }) {
  if (stallRetries !== null && retries >= stallRetries) {
    return { kind: "give-up", reason: stallRetries === 0 ? "stalled answers are not retried" : `the stalled answer was retried ${stallRetries} times` };
  }
  return { kind: "retry" };
}
