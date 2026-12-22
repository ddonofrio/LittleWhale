// The answer to one `node.send`, read from the lead's session events of that run: its text, how the turn ended,
// and the tokens the provider reported. A failed turn's text is a sentence a user can act on. Pure functions of
// the events; host/node.mjs collects them. The cost of the run is what the cost-accounting feature recorded in it.
import { runCost } from "../features/cost-accounting/rules.mjs";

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

/** The prefix of the session records features write (`plugin:littlewhale/<feature id>`). */
const RECORD_PREFIX = "plugin:littlewhale/";

/**
 * How a feature says it ended a turn in a way DeepSeek Harness has no reason for, such as a turn superseded by a
 * newer message: a `plugin:littlewhale/<feature id>` record whose data holds `turnEnd: { reason, text? }`, written
 * before the turn's `turn/end`. The answer takes that reason, and the text when one is given.
 * @param {{ type: string, data: any }} event
 * @returns {{ reason: string, text?: string } | null}
 */
export function turnEndOf(event) {
  if (typeof event?.type !== "string" || !event.type.startsWith(RECORD_PREFIX)) return null;
  const turnEnd = event.data?.turnEnd;
  return turnEnd && typeof turnEnd.reason === "string" && turnEnd.reason ? turnEnd : null;
}

/**
 * What a feature adds under the answer to the user, whatever the answer turns out to be: a string `answerNote` in the
 * data of a `plugin:littlewhale/<feature id>` record of the turn, such as the commands that go on running.
 * @param {{ type: string, data: any }} event
 * @returns {string | null}
 */
export function answerNoteOf(event) {
  const note = typeof event?.type === "string" && event.type.startsWith(RECORD_PREFIX) ? event.data?.answerNote : null;
  return typeof note === "string" && note ? note : null;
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
 *   usage: { input: number, output: number, cached: number }, cost: object | null }}  `cost`: the cost-accounting
 *   feature's totals of the run (`runCost`), null without its records
 */
export function answerOf({ events, session, interrupted = false }) {
  const usage = { input: 0, output: 0, cached: 0 };
  let text = "";
  /** The ending a feature recorded for the last turn, if any. */
  let recorded = null;
  let notes = [];
  for (const event of events) {
    if (event.type === "turn/start") {
      text = "";
      recorded = null;
      notes = [];
    }
    const note = answerNoteOf(event);
    if (note) notes.push(note);
    recorded = turnEndOf(event) ?? recorded;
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
  if (recorded && end && reason !== "interrupted" && reason !== "stopped") {
    reason = recorded.reason;
    if (typeof recorded.text === "string") text = recorded.text;
  }
  const error = reason === "error";
  // A feature that ended the turn as an error with words of its own (structured output that never came) gives them.
  if (error) text = recorded?.reason === "error" && typeof recorded.text === "string" ? recorded.text : end ? errorSentence(end.error) : NO_TURN_TEXT;
  else if (reason === "max-tokens" && !text) text = MAX_TOKENS_TEXT;
  if (!error && notes.length) text = [text.trimEnd(), ...notes].filter(Boolean).join("\n\n");
  return { text, error, stopped: reason === "stopped", interrupted: reason === "interrupted", reason, session, usage, cost: runCost(events) };
}
