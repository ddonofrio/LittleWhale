// The tool-call-parallelism rules as plain functions: which call of a step runs when only one may, and the note a
// skipped call gets. How many calls run at once is DeepSeek Harness's scheduler's, under the limit this feature
// gives each agent's tool executor (runtime/tool-surface.mjs). plugin.mjs applies the one-call rule.
//
// The skipped-call note is ported from Unsloth Studio, studio/backend/core/inference/tool_loop_controller.py
// (`tool_call_limit_nudge`, `canonical_arguments_text`), commit 2453070, AGPL-3.0.

/**
 * The position of a call among the tool calls of the step's assistant message, or -1 when it is not there.
 * @param {readonly { role?: string, content?: unknown }[]} messages  the session's messages, oldest first
 * @param {string} callId
 * @returns {number}
 */
export function callIndex(messages, callId) {
  const assistant = messages.findLast((message) => message?.role === "assistant");
  const calls = Array.isArray(assistant?.content) ? assistant.content.filter((block) => block?.type === "tool-call") : [];
  return calls.findIndex((block) => String(block.id) === String(callId));
}

/**
 * Whether a call runs under `oneCallPerStep`: only the step's first. A call the step's message does not hold
 * (a program's nested call) is not this rule's.
 * @param {number} index  callIndex's answer
 * @returns {boolean}
 */
export function runsAlone(index) {
  return index <= 0;
}

/**
 * The note a call skipped under `oneCallPerStep` gets as its result: Unsloth Studio's over-cap note for one call
 * and a limit of one, naming the call as Studio does (its name, a space, its arguments as compact JSON).
 * @param {string} tool
 * @param {unknown} args
 * @returns {string}
 */
export function skippedText(tool, args) {
  const shown = typeof args === "string" ? args : JSON.stringify(args ?? {});
  return `1 more tool call(s) in this batch were not executed because at most 1 tool calls run per turn: ${tool} ${shown}. Call them again if you still need their results, and do not describe results you did not receive.`;
}
