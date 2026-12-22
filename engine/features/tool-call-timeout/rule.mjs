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
 * The time limit of one tool call: the signal the tool runs with aborts when the caller cancels or when the timer
 * fires, whichever comes first, and only the timer's abort carries `reason()`. `lift` takes the limit off for the
 * rest of the call, which then ends only by itself or by the caller's cancel. It is for a call that lasts as long as
 * another agent's work, such as a subagent launch. `hold` stops the clock until `release`, and it goes on from where it
 * was: for the time a call waits for a model's provider that is away. Holds may overlap.
 * @param {{ upstream?: AbortSignal, timeoutMs: number, reason: () => Error, timers?: { set: (fn: () => void, ms: number) => unknown, clear: (id: unknown) => void, now: () => number } }} input
 * @returns {{ signal: AbortSignal, lift: () => void, hold: () => void, release: () => void, dispose: () => void }}
 */
export function callClock({ upstream, timeoutMs, reason, timers = { set: setTimeout, clear: clearTimeout, now: Date.now } }) {
  const timer = new AbortController();
  let left = timeoutMs;
  let since = 0;
  let id = null;
  let holds = 0;
  let over = false;
  const arm = () => {
    since = timers.now();
    id = timers.set(() => {
      over = true;
      timer.abort(reason());
    }, left);
  };
  const disarm = () => {
    over = true;
    timers.clear(id);
  };
  arm();
  return {
    // AbortSignal.any takes the reason of whichever aborts first, so a caller's cancel stays an ordinary abort.
    signal: upstream ? AbortSignal.any([upstream, timer.signal]) : timer.signal,
    lift: disarm,
    hold() {
      holds += 1;
      if (over || holds > 1) return;
      timers.clear(id);
      left = Math.max(0, left - (timers.now() - since));
    },
    release() {
      holds -= 1;
      if (!over && holds === 0) arm();
    },
    dispose: disarm,
  };
}
