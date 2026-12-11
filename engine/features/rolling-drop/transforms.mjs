// The rolling-drop gateway transform: the placeholder assistant text between two user messages a drop left touching
// (R6), which strict chat templates reject, on an OpenAI Chat Completions request (the request field
// `rollingPlaceholder`: the ordinals, among the request's user messages, of the second of each pair). The text is
// Unsloth Studio's `_OMITTED_TOOL_EXCHANGE` (studio/backend/core/inference/context_window.py, AGPL-3.0, commit 2453070).
import { isChatCompletions } from "../../gateway/request-fields.mjs";

/** The request field the plugin sets: `{ before: number[], text: string }`. */
export const FIELD = "rollingPlaceholder";

/**
 * A Chat Completions body with the placeholder put before each user message named whose predecessor is a user message.
 * @param {object} body
 * @param {{ before: number[], text: string }} field
 * @returns {object}
 */
export function applyPlaceholders(body, field) {
  const before = new Set(field?.before ?? []);
  const messages = [];
  let users = 0;
  for (const message of body.messages ?? []) {
    if (message?.role === "user") {
      if (before.has(users) && messages.at(-1)?.role === "user") messages.push({ role: "assistant", content: field.text });
      users += 1;
    }
    messages.push(message);
  }
  return messages.length === (body.messages ?? []).length ? body : { ...body, messages };
}

/** @type {import("../../gateway/types.mjs").Transform} */
export const placeholderTransform = {
  id: "rolling-drop-placeholder",
  applies: (context) => isChatCompletions(context) && Array.isArray(context.fields?.[FIELD]?.before),
  request: (body, context) => applyPlaceholders(body, context.fields[FIELD]),
};
