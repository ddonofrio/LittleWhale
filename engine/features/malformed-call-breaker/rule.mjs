// The malformed-call-breaker feature's rule, as plain functions: which tool results are invalid-argument failures,
// how a run of them is counted, when the run ends the turn, and the error the turn ends with.
//
// Ported from Kilo Code (MIT, commit 7c44bcc): packages/opencode/src/kilocode/session/processor.ts
// (`malformedToolGuard`, `malformedToolFailure`).

/** The error code of a tool result whose arguments were invalid, as DeepSeek Harness and tool-call-repair record it. */
export const INVALID_ARGS = "INVALID_ARGS";

/** The code of the error a turn ends with when the run reaches the limit. */
export const BREAKER_CODE = "MALFORMED_TOOL_CALLS";

/**
 * Whether a tool result is an invalid-argument failure.
 * @param {{ isError?: boolean, error?: { info?: { code?: string } } } | undefined} result
 * @returns {boolean}
 */
export function isInvalidArguments(result) {
  return Boolean(result?.isError) && result?.error?.info?.code === INVALID_ARGS;
}

/**
 * The run after one more result: an invalid-argument failure adds one and names its tool; any other result, a
 * success or another error, starts the run over.
 * @param {{ count: number, tool: string | null }} run
 * @param {{ tool: string, result: object }} next
 * @returns {{ count: number, tool: string | null }}
 */
export function nextRun(run, { tool, result }) {
  return isInvalidArguments(result) ? { count: run.count + 1, tool } : { count: 0, tool: null };
}

/**
 * Whether a run ends the turn.
 * @param {number} count
 * @param {number | null} limit  null: no limit
 * @returns {boolean}
 */
export function trips(count, limit) {
  return limit !== null && limit !== undefined && count >= limit;
}

/**
 * The error the turn ends with (Kilo Code's `malformedToolFailure`, with the limit in place of its fixed 3).
 * @param {string} tool
 * @param {number} limit
 * @returns {string}
 */
export function breakerText(tool, limit) {
  return `Stopped after ${limit} consecutive invalid-argument failures for the "${tool}" tool. The model kept re-issuing malformed input, so the turn was aborted to avoid burning tokens.`;
}
