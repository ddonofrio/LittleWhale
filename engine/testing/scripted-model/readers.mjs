// Readers for tests: what a recorded Chat Completions or Responses request holds, as plain text and lists. They only
// read the request's body; they do not check that it is valid.

/** @typedef {import("./types.mjs").RecordedRequest} RecordedRequest */

/** The messages of a request, or none: a Chat Completions request's `messages`, a Responses request's `input`. */
function messagesOf(request) {
  const messages = request?.body?.messages ?? request?.body?.input;
  if (typeof messages === "string") return [{ role: "user", content: messages }];
  return Array.isArray(messages) ? messages : [];
}

/** The parts of a content that hold text: Chat Completions' `text`, Responses' `input_text` and `output_text`. */
const TEXT_PARTS = new Set(["text", "input_text", "output_text"]);

/** The text of a message's content: a string as it is, the text parts of an array joined by new lines. */
function contentText(content) {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content.filter((part) => TEXT_PARTS.has(part?.type) && typeof part.text === "string").map((part) => part.text).join("\n");
}

/**
 * The text of the request's last user message; empty when it has none.
 * @param {RecordedRequest} request
 * @returns {string}
 */
export function lastUserText(request) {
  const message = messagesOf(request).findLast((item) => item?.role === "user");
  return message ? contentText(message.content) : "";
}

/**
 * The request's tool results, in order: each `tool` message's call id and text, or each `function_call_output`
 * item's.
 * @param {RecordedRequest} request
 * @returns {{id: string, text: string}[]}
 */
export function toolResults(request) {
  return messagesOf(request).flatMap((item) => {
    if (item?.role === "tool") return [{ id: item.tool_call_id, text: contentText(item.content) }];
    if (item?.type === "function_call_output") return [{ id: item.call_id, text: contentText(item.output) }];
    return [];
  });
}

/**
 * The names of the tools the request offers the model.
 * @param {RecordedRequest} request
 * @returns {string[]}
 */
export function toolNames(request) {
  const tools = request?.body?.tools;
  return Array.isArray(tools) ? tools.map((tool) => tool?.function?.name ?? tool?.name).filter((name) => typeof name === "string") : [];
}

/**
 * The text of the request's system and developer messages, joined by blank lines.
 * @param {RecordedRequest} request
 * @returns {string}
 */
export function systemText(request) {
  return messagesOf(request).filter((item) => item?.role === "system" || item?.role === "developer").map((item) => contentText(item.content)).join("\n\n");
}
