// The answer to one `node.send`, read from the lead's session events of that run: its text, how the turn ended,
// and the tokens the provider reported. A failed turn's text is a sentence a user can act on. Pure functions of
// the events; host/node.mjs collects them.

/** How a turn ended, as api.md names it, for each kind of DeepSeek Harness's `turn/end` reason. */
const REASONS = {
  completed: "completed",
  forked: "completed",
  "max-tokens": "max-tokens",
  blocked: "blocked",
  error: "error",
  interrupted: "interrupted",
};

/** The text of an answer whose turn was cut by the token limit and wrote nothing. */
export const MAX_TOKENS_TEXT = "The model reached its output limit before it finished answering.";

/** The text of an answer to a run that ended without a turn, such as a message refused before it started. */
export const NO_TURN_TEXT = "The agent did not start a turn for this message.";

/**
 * A sentence telling a user what went wrong with a model request.
 * @param {{ message?: string, code?: string, status?: number } | undefined} failure  DeepSeek Harness's LlmFailure
 * @returns {string}
 */
export function errorSentence(failure) {
  const detail = providerMessage(String(failure?.message ?? ""));
  const status = Number.isInteger(failure?.status) ? ` (HTTP ${failure.status})` : "";
  const what = detail ? `: ${detail.replace(/[.\s]+$/, "")}.` : ".";
  if (failure?.status === 401 || failure?.status === 403) return `The model provider refused the key${status}${what} Check the provider's API key.`;
  if (failure?.status === 429) return `The model provider is limiting requests${status}${what} Wait a moment and send again.`;
  return `The model request failed${status}${what}`;
}

/**
 * The provider's own words in a failure message: pi-ai writes `<status>: <body>`, and a JSON body holds the message
 * in `message` or `error.message`.
 * @param {string} message
 * @returns {string}
 */
export function providerMessage(message) {
  const body = message.trim().replace(/^\d{3}:\s*/, "");
  try {
    const parsed = JSON.parse(body);
    const said = parsed?.error?.message ?? parsed?.message ?? (typeof parsed?.error === "string" ? parsed.error : null);
    if (typeof said === "string" && said.trim()) return said.trim().replace(/\s+/g, " ");
  } catch {
    // Not JSON: the message is the provider's words as they are.
  }
  return body.replace(/\s+/g, " ");
}

/** The text parts of an assistant message, joined. */
function textOf(message) {
  return (message?.content ?? []).filter((part) => part?.type === "text").map((part) => part.text ?? "").join("");
}

/**
 * The answer of one run.
 * @param {object} input
 * @param {{ type: string, data: any }[]} input.events  the lead session's events of the run, in order
 * @param {string} input.session  the lead's session id
 * @param {boolean} [input.interrupted]  the run ended because the node was interrupted
 * @returns {{ text: string, error: boolean, stopped: boolean, interrupted: boolean, reason: string, session: string,
 *   usage: { input: number, output: number, cached: number } }}
 */
export function answerOf({ events, session, interrupted = false }) {
  const usage = { input: 0, output: 0, cached: 0 };
  let text = "";
  for (const event of events) {
    if (event.type === "turn/start") text = "";
    if (event.type !== "assistant/message") continue;
    const reported = event.data?.usage;
    if (reported) {
      usage.input += reported.inputTokens ?? 0;
      usage.output += reported.outputTokens ?? 0;
      usage.cached += reported.cacheReadTokens ?? 0;
    }
    const written = textOf(event.data?.message);
    if (written) text = written;
  }
  const end = events.findLast((event) => event.type === "turn/end")?.data?.reason;
  let reason;
  if (!end) reason = interrupted ? "interrupted" : "error";
  else if (end.kind === "aborted") reason = interrupted ? "interrupted" : "stopped";
  else reason = REASONS[end.kind] ?? "completed";
  if (interrupted && reason !== "completed") reason = "interrupted";
  const error = reason === "error";
  if (error) text = end ? errorSentence(end.error) : NO_TURN_TEXT;
  else if (reason === "max-tokens" && !text) text = MAX_TOKENS_TEXT;
  return { text, error, stopped: reason === "stopped", interrupted: reason === "interrupted", reason, session, usage };
}
