// The tool-call-timeout rule, as plain functions: how long one tool call may run, given the harness's limit and
// the tool's own declared `timeoutMs`, and the error result the model reads when the limit passes. The message and
// the code are DeepSeek Harness's (`packages/guard/timeout-policy/src/index.ts`, MIT). plugin.mjs applies them.

/** The error code of a tool call stopped by its time limit; DeepSeek Harness's timeout-policy owns the same code. */
export const TOOL_TIMEOUT = "TOOL_TIMEOUT";

/** Milliseconds in a second: the option is in seconds, tools declare milliseconds. */
const MS_PER_SECOND = 1000;

/**
 * How long a tool call may run, in milliseconds: the smaller of the harness's limit and the tool's own declared
 * `timeoutMs`, or null when neither sets one.
 * @param {number | null | undefined} toolTimeout  the option, in seconds; null for no limit
 * @param {number | undefined} declaredMs  the tool's own `timeoutMs`
 * @returns {number | null}
 */
export function budgetMs(toolTimeout, declaredMs) {
  const limits = [];
  if (Number.isFinite(toolTimeout) && toolTimeout > 0) limits.push(toolTimeout * MS_PER_SECOND);
  if (Number.isFinite(declaredMs) && declaredMs > 0) limits.push(declaredMs);
  return limits.length ? Math.min(...limits) : null;
}

/**
 * Sent to the model as the call's result when its time limit passed: DeepSeek Harness's timeout-policy result,
 * an error with the code `TOOL_TIMEOUT`.
 * @param {number} timeoutMs
 * @returns {{ content: { type: "text", text: string }[], isError: true, error: { message: string, info: { name: string, code: string } } }}
 */
export function timeoutResult(timeoutMs) {
  const message = `tool call timed out after ${timeoutMs}ms`;
  return {
    content: [{ type: "text", text: `Error: ${message}` }],
    isError: true,
    error: { message, info: { name: "ToolTimeoutError", code: TOOL_TIMEOUT } },
  };
}

/**
 * The time limit of one tool call, as a timer the call's own work may pause and restart: the signal the tool runs
 * with aborts when the caller cancels or when the timer fires, whichever comes first, and only the timer's abort
 * carries `reason()`. `hold` stops the timer while the call waits for its turn (time that is not the call's work);
 * `restart` gives the call its whole limit again from now, when its work starts. Neither does anything once the
 * timer fired or the call ended. They exist for a call that waits in a queue, such as a subagent launch waiting for
 * a place, and are not a way to get more time.
 * @param {{ upstream?: AbortSignal, timeoutMs: number, reason: () => Error, timers?: { set: (fn: () => void, ms: number) => unknown, clear: (id: unknown) => void } }} input
 * @returns {{ signal: AbortSignal, hold: () => void, restart: () => void, dispose: () => void }}
 */
export function callClock({ upstream, timeoutMs, reason, timers = { set: setTimeout, clear: clearTimeout } }) {
  const timer = new AbortController();
  let id = null;
  let over = false;
  const disarm = () => {
    if (id !== null) timers.clear(id);
    id = null;
  };
  const arm = () => {
    id = timers.set(() => {
      id = null;
      over = true;
      timer.abort(reason());
    }, timeoutMs);
  };
  arm();
  return {
    // AbortSignal.any takes the reason of whichever aborts first, so a caller's cancel stays an ordinary abort.
    signal: upstream ? AbortSignal.any([upstream, timer.signal]) : timer.signal,
    hold() {
      if (!over) disarm();
    },
    restart() {
      if (over) return;
      disarm();
      arm();
    },
    dispose() {
      over = true;
      disarm();
    },
  };
}
