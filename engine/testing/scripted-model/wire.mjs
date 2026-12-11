// How a step of the scripted model looks on the wire, as OpenAI's Chat Completions API sends it: the chunks of a
// stream, the body of a completion, the envelope of an error. Plain functions from a step and its request's
// context to values; sending them is server.mjs's job.

/** @typedef {import("./types.mjs").AnswerStep} AnswerStep */
/** @typedef {import("./types.mjs").RenderContext} RenderContext */

/** Characters a token, for the usage the server makes up when a step gives none: the usual rough rule for English. */
const CHARACTERS_PER_TOKEN = 4;

/**
 * Tokens in a text, estimated.
 * @param {string} text
 * @returns {number}
 */
export function estimateTokens(text) {
  return Math.ceil(text.length / CHARACTERS_PER_TOKEN);
}

/**
 * A request's prompt tokens, estimated from its messages serialized.
 * @param {any} body  the request's JSON body
 * @returns {number}
 */
export function promptTokens(body) {
  return estimateTokens(JSON.stringify(body?.messages ?? []));
}

/**
 * The usage an answer reports: the step's own numbers, or the request's prompt tokens and the answer's estimated
 * completion tokens. Other fields the step's usage gives, such as `prompt_tokens_details` or a provider's `cost`, are
 * sent as given; a step whose usage is `false` reports none.
 * @param {AnswerStep} step
 * @param {RenderContext} context
 * @returns {{prompt_tokens: number, completion_tokens: number, total_tokens: number} | null}
 */
export function usageOf(step, context) {
  if (step.usage === false) return null;
  const written = step.reasoning + step.text + step.toolCalls.map((item) => item.name + item.arguments).join("");
  const prompt = step.usage?.prompt_tokens ?? context.promptTokens;
  const completion = step.usage?.completion_tokens ?? estimateTokens(written);
  return { ...step.usage, prompt_tokens: prompt, completion_tokens: completion, total_tokens: prompt + completion };
}

/** The usage fields of an answer: `{ usage }`, or nothing when the step reports none. */
function usageField(step, context) {
  const usage = usageOf(step, context);
  return usage ? { usage } : {};
}

/** The id of the answer to request `number`. */
const completionId = (context) => `chatcmpl-scripted-${context.number}`;
/** The id the server gives tool call `index` of request `number` when the step gives none. */
const toolCallId = (context, index) => `call_${context.number}_${index}`;

/** A text cut into pieces of `size` characters; one piece, possibly empty, when `size` is null. */
function pieces(text, size) {
  if (size === null || text.length <= size) return [text];
  const result = [];
  for (let start = 0; start < text.length; start += size) result.push(text.slice(start, start + size));
  return result;
}

/** One chunk of a stream. */
function chunkOf(context, delta, finish = null) {
  return { id: completionId(context), object: "chat.completion.chunk", created: context.created, model: context.model, choices: [{ index: 0, delta, finish_reason: finish }] };
}

/**
 * The chunks a streamed answer sends, in order: reasoning deltas, text deltas, tool call deltas, then one chunk with
 * an empty delta, the finish reason, and the usage. The first delta carries `role: "assistant"`. `data: [DONE]`
 * is not a chunk and is not included.
 * @param {AnswerStep} step
 * @param {RenderContext} context
 * @returns {object[]}
 */
export function streamChunks(step, context) {
  const deltas = [];
  if (step.reasoning) for (const piece of pieces(step.reasoning, step.chunkSize)) deltas.push({ reasoning_content: piece });
  if (step.text || !step.toolCalls.length) for (const piece of pieces(step.text, step.chunkSize)) deltas.push({ content: piece });
  step.toolCalls.forEach((item, index) => {
    const [first, ...rest] = pieces(item.arguments, step.chunkSize);
    deltas.push({ tool_calls: [{ index, id: item.id ?? toolCallId(context, index), type: "function", function: { name: item.name, arguments: first } }] });
    for (const piece of rest) deltas.push({ tool_calls: [{ index, function: { arguments: piece } }] });
  });
  deltas[0] = { role: "assistant", ...deltas[0] };
  return [...deltas.map((delta) => chunkOf(context, delta)), { ...chunkOf(context, {}, step.finish), ...usageField(step, context) }];
}

/**
 * The chunks a stalled stream sends: the first `afterChunks` chunks of its answer, never the finishing one.
 * @param {import("./types.mjs").StallStep} step
 * @param {RenderContext} context
 * @returns {object[]}
 */
export function stallChunks(step, context) {
  return streamChunks(step.from, context).slice(0, -1).slice(0, step.afterChunks);
}

/**
 * The body of a non-streamed answer: one `chat.completion` with the whole message. `content` is null when the
 * answer has tool calls and no text, as OpenAI sends it.
 * @param {AnswerStep} step
 * @param {RenderContext} context
 * @returns {object}
 */
export function completionOf(step, context) {
  const message = { role: "assistant", content: step.text || (step.toolCalls.length ? null : "") };
  if (step.reasoning) message.reasoning_content = step.reasoning;
  if (step.toolCalls.length) {
    message.tool_calls = step.toolCalls.map((item, index) => ({ id: item.id ?? toolCallId(context, index), type: "function", function: { name: item.name, arguments: item.arguments } }));
  }
  return {
    id: completionId(context), object: "chat.completion", created: context.created, model: context.model,
    choices: [{ index: 0, message, finish_reason: step.finish }],
    ...usageField(step, context),
  };
}

/**
 * The HTTP status, headers, and body of an error step, in OpenAI's envelope `{error: {message, type, param, code}}`.
 * @param {import("./types.mjs").FailStep} step
 * @param {RenderContext} context
 * @returns {{status: number, headers: Record<string, string>, body: object}}
 */
export function errorOf(step, context) {
  const message = typeof step.message === "function" ? step.message(context) : step.message;
  return {
    status: step.status,
    headers: step.retryAfter === null ? {} : { "retry-after": String(step.retryAfter) },
    body: { error: { message, type: step.type, param: null, code: step.code } },
  };
}

/**
 * OpenAI's error envelope for an error the server itself reports.
 * @param {string} message
 * @param {string} type
 * @param {string | null} code
 * @returns {object}
 */
export function envelope(message, type, code) {
  return { error: { message, type, param: null, code } };
}
