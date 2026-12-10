// The steps of a scripted model: plain values that say what the model answers to one request. This module builds
// and checks them; it does not render them on the wire (wire.mjs) or serve them (server.mjs). See README.md.

/** @typedef {import("./types.mjs").AnswerOptions} AnswerOptions */
/** @typedef {import("./types.mjs").AnswerStep} AnswerStep */

/** The text a stalled stream sends before it stalls, four characters a chunk, when the test gives none. */
const STALL_TEXT = "Working on it.";
const STALL_CHUNK = 4;

/** Throw a TypeError naming the mistake in a test's script. */
function refuse(message) {
  throw new TypeError(message);
}

/** The shared answer options, checked and with their defaults. */
function answerOptions(options, finish) {
  const { reasoning = "", usage = null, chunkSize = null, delayMs = 0, until = null } = options;
  if (typeof reasoning !== "string") refuse("reasoning must be a string.");
  if (chunkSize !== null && !(Number.isInteger(chunkSize) && chunkSize > 0)) refuse("chunkSize must be a positive integer, or left out to send the whole text at once.");
  if (!(Number.isFinite(delayMs) && delayMs >= 0)) refuse("delayMs must be a number of milliseconds, zero or more.");
  if (until !== null && typeof until !== "function") refuse("until must be a function that returns a promise, or left out to answer at once.");
  return { reasoning, finish: options.finish ?? finish, usage, chunkSize, delayMs, ...(until ? { until } : {}) };
}

/** One tool call, checked. */
function toolCall(name, argumentsText, id, caller) {
  if (typeof name !== "string" || !name) refuse(`${caller} needs a tool name.`);
  return { id, name, arguments: argumentsText };
}

/**
 * A text answer.
 * @param {string} text
 * @param {AnswerOptions} [options]
 * @returns {AnswerStep}
 */
export function say(text, options = {}) {
  if (typeof text !== "string") refuse("say(text) takes a string.");
  const { reasoning, finish, usage, chunkSize, delayMs, until } = answerOptions(options, "stop");
  return { kind: "answer", reasoning, text, toolCalls: [], finish, usage, chunkSize, delayMs, ...(until ? { until } : {}) };
}

/**
 * An answer with tool calls whose arguments are JSON.
 * @param {{name: string, args?: object, id?: string}[]} list
 * @param {AnswerOptions & {text?: string}} [options]  `text` is sent before the calls
 * @returns {AnswerStep}
 */
export function calls(list, options = {}) {
  if (!Array.isArray(list) || !list.length) refuse("calls(list) needs at least one {name, args} in its list.");
  const toolCalls = list.map((item) => toolCall(item?.name, JSON.stringify(item.args ?? {}), item.id, "call(name, args)"));
  return { ...say(options.text ?? "", { ...options, finish: options.finish ?? "tool_calls" }), toolCalls };
}

/**
 * An answer with one tool call whose arguments are JSON.
 * @param {string} name
 * @param {object} [args]
 * @param {AnswerOptions & {id?: string, text?: string}} [options]
 * @returns {AnswerStep}
 */
export function call(name, args = {}, options = {}) {
  if (typeof name !== "string" || !name) refuse("call(name, args) needs a tool name.");
  return calls([{ name, args, id: options.id }], options);
}

/**
 * An answer with one tool call whose arguments are sent exactly as given, for malformed JSON.
 * @param {string} name
 * @param {string} argumentsText
 * @param {AnswerOptions & {id?: string, text?: string}} [options]
 * @returns {AnswerStep}
 */
export function callRaw(name, argumentsText, options = {}) {
  if (typeof argumentsText !== "string") refuse("callRaw(name, argumentsText) takes the arguments as a string; use call() for an object.");
  return { ...call(name, {}, options), toolCalls: [toolCall(name, argumentsText, options.id, "callRaw(name, argumentsText)")] };
}

/**
 * The exact payloads to send as SSE `data:` lines: an object as JSON, a string as it is. Nothing is added, not even
 * `[DONE]`. With `stream: false`, the first payload is the whole body.
 * @param {(object | string)[]} payloads
 * @param {{delayMs?: number}} [options]
 * @returns {import("./types.mjs").RawStep}
 */
export function raw(payloads, { delayMs = 0 } = {}) {
  if (!Array.isArray(payloads)) refuse("raw(payloads) takes an array of objects and strings.");
  return { kind: "raw", payloads, delayMs };
}

/**
 * An HTTP error in OpenAI's error envelope.
 * @param {number} status  400 to 599
 * @param {{code?: string | null, message?: string | ((context: import("./types.mjs").RenderContext) => string), type?: string, retryAfter?: number | null}} [options]
 * @returns {import("./types.mjs").FailStep}
 */
export function fail(status, { code = null, message = `Scripted error ${status}.`, type = status >= 500 ? "server_error" : "invalid_request_error", retryAfter = null } = {}) {
  if (!(Number.isInteger(status) && status >= 400 && status <= 599)) refuse("fail(status) takes an HTTP error status, 400 to 599.");
  return { kind: "fail", status, code, message, type, retryAfter };
}

/**
 * The error a provider sends when the prompt is longer than the context window: OpenAI's 400
 * `context_length_exceeded`, with OpenAI's sentence. The window is the model's `contextWindow` (one less than the
 * request's tokens when the script gives none), and the request is always reported as at least one token past it.
 * @returns {import("./types.mjs").FailStep}
 */
export function overflow() {
  return fail(400, {
    code: "context_length_exceeded",
    type: "invalid_request_error",
    message: ({ contextWindow, promptTokens }) => {
      const window = contextWindow ?? Math.max(1, promptTokens - 1);
      const tokens = Math.max(promptTokens, window + 1);
      return `This model's maximum context length is ${window} tokens. However, your messages resulted in ${tokens} tokens. Please reduce the length of the messages.`;
    },
  });
}

/**
 * OpenAI's 429, with `Retry-After`.
 * @param {number} [seconds]
 * @returns {import("./types.mjs").FailStep}
 */
export function rateLimit(seconds = 1) {
  return fail(429, { code: "rate_limit_exceeded", type: "requests", message: `Rate limit reached for requests. Please try again in ${seconds}s.`, retryAfter: seconds });
}

/**
 * OpenAI's 500.
 * @returns {import("./types.mjs").FailStep}
 */
export function serverError() {
  return fail(500, { message: "The server had an error while processing your request.", type: "server_error" });
}

/** A stall step, checked. */
function stall(kind, { afterChunks = 0, from = say(STALL_TEXT, { chunkSize: STALL_CHUNK }) }) {
  if (!(Number.isInteger(afterChunks) && afterChunks >= 0)) refuse("afterChunks must be a whole number, zero or more.");
  if (from?.kind !== "answer") refuse("from must be a step made by say, call, calls, or callRaw.");
  return { kind, afterChunks, from };
}

/**
 * Send the first `afterChunks` chunks of `from` (default none), then keep the stream open until the client goes
 * away. The finishing chunk is never sent.
 * @param {{afterChunks?: number, from?: AnswerStep}} [options]
 * @returns {import("./types.mjs").StallStep}
 */
export function hang(options = {}) {
  return stall("hang", options);
}

/**
 * Send the first `afterChunks` chunks of `from` (default none), then drop the connection.
 * @param {{afterChunks?: number, from?: AnswerStep}} [options]
 * @returns {import("./types.mjs").StallStep}
 */
export function disconnect(options = {}) {
  return stall("disconnect", options);
}

/**
 * A stream that ends at once: only `data: [DONE]`, no chunk and no finish reason.
 * @returns {import("./types.mjs").EmptyStep}
 */
export function empty() {
  return { kind: "empty" };
}
