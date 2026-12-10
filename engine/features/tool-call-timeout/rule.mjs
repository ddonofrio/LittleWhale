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
