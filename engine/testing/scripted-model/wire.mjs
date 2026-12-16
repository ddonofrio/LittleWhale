// How a step of the scripted model looks on the wire, as OpenAI's Chat Completions API sends it (the chunks of a
// stream, the body of a completion) and as OpenAI's Responses API sends it (the events of a stream, the body of a
// response), and the envelope of an error. Plain functions from a step and its request's context to values; sending
// them is server.mjs's job.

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
 * A request's prompt tokens, estimated from its messages serialized: a Chat Completions request's `messages`, a
 * Responses request's `input`.
 * @param {any} body  the request's JSON body
 * @returns {number}
 */
export function promptTokens(body) {
  return estimateTokens(JSON.stringify(body?.messages ?? body?.input ?? []));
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

/**
 * The usage a Responses answer reports: `usageOf`'s numbers under the Responses API's names. `prompt_tokens` is
 * `input_tokens`, `completion_tokens` is `output_tokens`, and their details (`prompt_tokens_details.cached_tokens`,
 * `completion_tokens_details.reasoning_tokens`) are `input_tokens_details` and `output_tokens_details`; other fields
 * the step's usage gives are sent as given.
 * @param {AnswerStep} step
 * @param {RenderContext} context
 * @returns {object | null}
 */
export function responsesUsageOf(step, context) {
  const usage = usageOf(step, context);
  if (!usage) return null;
  const { prompt_tokens, completion_tokens, total_tokens, prompt_tokens_details, completion_tokens_details, ...rest } = usage;
  return {
    ...rest,
    input_tokens: prompt_tokens,
    input_tokens_details: { cached_tokens: prompt_tokens_details?.cached_tokens ?? 0 },
    output_tokens: completion_tokens,
    output_tokens_details: { reasoning_tokens: completion_tokens_details?.reasoning_tokens ?? 0 },
    total_tokens,
  };
}

/** The id of the Responses answer to request `number`. */
const responseId = (context) => `resp_scripted_${context.number}`;

/** The items of a Responses answer, in output order: reasoning, the message, then one function call per tool call. */
function responseItems(step, context) {
  const items = [];
  if (step.reasoning) items.push({ type: "reasoning", id: `rs_${context.number}_${items.length}`, summary: [{ type: "summary_text", text: step.reasoning }] });
  if (step.text || !step.toolCalls.length) {
    items.push({ type: "message", id: `msg_${context.number}_${items.length}`, role: "assistant", status: "completed", content: [{ type: "output_text", text: step.text, annotations: [] }] });
  }
  step.toolCalls.forEach((item, index) => {
    items.push({ type: "function_call", id: `fc_${context.number}_${items.length}`, call_id: item.id ?? toolCallId(context, index), name: item.name, arguments: item.arguments, status: "completed" });
  });
  return items;
}

/** The status a Responses answer ends with, from the step's finish reason. */
function responseStatus(step) {
  if (step.finish === "stop" || step.finish === "tool_calls") return { status: "completed", incomplete_details: null };
  return { status: "incomplete", incomplete_details: { reason: step.finish === "length" ? "max_output_tokens" : step.finish } };
}

/** The response object of an answer: in progress with no output, or finished with its items and usage. */
function responseObject(step, context, finished) {
  const base = { id: responseId(context), object: "response", created_at: context.created, model: context.model };
  if (!finished) return { ...base, status: "in_progress", output: [], usage: null };
  return { ...base, ...responseStatus(step), output: responseItems(step, context), usage: responsesUsageOf(step, context) };
}

/**
 * The events a streamed Responses answer sends, in order, each with its `type`: `response.created`; for each output
 * item, `response.output_item.added`, its deltas (reasoning summary text, output text, or function call arguments,
 * cut by `chunkSize`) and their `done` events, then `response.output_item.done`; and last `response.completed`, or
 * `response.incomplete` when the step's finish reason is not `stop` (`length` is `max_output_tokens`), with the
 * output and the usage.
 * @param {AnswerStep} step
 * @param {RenderContext} context
 * @returns {object[]}
 */
export function responsesEvents(step, context) {
  const events = [{ type: "response.created", response: responseObject(step, context, false) }];
  responseItems(step, context).forEach((item, output_index) => {
    if (item.type === "reasoning") {
      const text = item.summary[0].text;
      events.push({ type: "response.output_item.added", output_index, item: { ...item, summary: [] } });
      events.push({ type: "response.reasoning_summary_part.added", item_id: item.id, output_index, summary_index: 0, part: { type: "summary_text", text: "" } });
      for (const delta of pieces(text, step.chunkSize)) events.push({ type: "response.reasoning_summary_text.delta", item_id: item.id, output_index, summary_index: 0, delta });
      events.push({ type: "response.reasoning_summary_text.done", item_id: item.id, output_index, summary_index: 0, text });
    } else if (item.type === "message") {
      const { text } = item.content[0];
      events.push({ type: "response.output_item.added", output_index, item: { ...item, status: "in_progress", content: [] } });
      events.push({ type: "response.content_part.added", item_id: item.id, output_index, content_index: 0, part: { type: "output_text", text: "", annotations: [] } });
      for (const delta of pieces(text, step.chunkSize)) events.push({ type: "response.output_text.delta", item_id: item.id, output_index, content_index: 0, delta });
      events.push({ type: "response.output_text.done", item_id: item.id, output_index, content_index: 0, text });
      events.push({ type: "response.content_part.done", item_id: item.id, output_index, content_index: 0, part: item.content[0] });
    } else {
      events.push({ type: "response.output_item.added", output_index, item: { ...item, arguments: "", status: "in_progress" } });
      for (const delta of pieces(item.arguments, step.chunkSize)) events.push({ type: "response.function_call_arguments.delta", item_id: item.id, output_index, delta });
      events.push({ type: "response.function_call_arguments.done", item_id: item.id, output_index, arguments: item.arguments });
    }
    events.push({ type: "response.output_item.done", output_index, item });
  });
  const response = responseObject(step, context, true);
  events.push({ type: response.status === "completed" ? "response.completed" : "response.incomplete", response });
  return events.map((event, index) => ({ ...event, sequence_number: index }));
}

/**
 * The events a stalled Responses stream sends: the first `afterChunks` events of its answer, never the last one.
 * @param {import("./types.mjs").StallStep} step
 * @param {RenderContext} context
 * @returns {object[]}
 */
export function responsesStallEvents(step, context) {
  return responsesEvents(step.from, context).slice(0, -1).slice(0, step.afterChunks);
}

/**
 * The body of a non-streamed Responses answer: one `response` with the whole output and the usage.
 * @param {AnswerStep} step
 * @param {RenderContext} context
 * @returns {object}
 */
export function responseOf(step, context) {
  return responseObject(step, context, true);
}
