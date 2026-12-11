// The checkpoint-reset gateway transform: the carried-forward block appended to the first system message when the
// request is built (DECISIONS C6), on an OpenAI Chat Completions request (the request field `carriedForward`), or a
// system message of its own when there is none. Unsloth Studio's `_append_to_system` (studio/backend/core/inference/
// checkpoint.py, AGPL-3.0, commit 2453070).
import { isChatCompletions } from "../../gateway/request-fields.mjs";

/** The request field the plugin sets: `{ text: string }`. */
export const FIELD = "carriedForward";

/**
 * A Chat Completions body with the block appended to its first system message.
 * @param {object} body
 * @param {{ text: string }} field
 * @returns {object}
 */
export function applyBlock(body, field) {
  const messages = [...(body.messages ?? [])];
  const at = messages.findIndex((message) => message?.role === "system" || message?.role === "developer");
  if (at < 0) return { ...body, messages: [{ role: "system", content: field.text }, ...messages] };
  const message = messages[at];
  if (typeof message.content === "string") messages[at] = { ...message, content: message.content ? `${message.content.trimEnd()}\n\n${field.text}` : field.text };
  else messages[at] = { ...message, content: [...(message.content ?? []), { type: "text", text: `\n\n${field.text}` }] };
  return { ...body, messages };
}

/** @type {import("../../gateway/types.mjs").Transform} */
export const blockTransform = {
  id: "checkpoint-carried-forward",
  applies: (context) => isChatCompletions(context) && typeof context.fields?.[FIELD]?.text === "string" && context.fields[FIELD].text !== "",
  request: (body, context) => applyBlock(body, context.fields[FIELD]),
};
