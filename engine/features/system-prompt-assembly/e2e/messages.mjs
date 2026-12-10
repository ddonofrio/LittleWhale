// Readers of a scripted model's request the prompt features' end-to-end tests share: the text of each user message,
// in order. Not a test file itself.

/**
 * The text of a message's content, its text parts joined.
 * @param {unknown} content
 * @returns {string}
 */
function textOf(content) {
  if (typeof content === "string") return content;
  return Array.isArray(content) ? content.filter((part) => part?.type === "text").map((part) => part.text).join("") : "";
}

/**
 * The texts of a request's user messages, in order.
 * @param {{ body: { messages?: { role: string, content: unknown }[] } }} request
 * @returns {string[]}
 */
export function userTexts(request) {
  return (request.body?.messages ?? []).filter((message) => message.role === "user").map((message) => textOf(message.content));
}

/**
 * The parts of each user message of a request, as text, in order: a message closed by an added part has two.
 * @param {{ body: { messages?: { role: string, content: unknown }[] } }} request
 * @returns {string[][]}
 */
export function userParts(request) {
  return (request.body?.messages ?? [])
    .filter((message) => message.role === "user")
    .map((message) => (typeof message.content === "string" ? [message.content] : message.content.filter((part) => part?.type === "text").map((part) => part.text)));
}
