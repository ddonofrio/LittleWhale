// The checkpoint-reset gateway transform: the carried-forward block appended to the first system message when the
// request is built (DECISIONS C6), on an OpenAI Chat Completions request or the first system or developer item of an
// OpenAI Responses request's input (the request field `carriedForward`), or a system message of its own when there
// is none. Unsloth Studio's `_append_to_system` (studio/backend/core/inference/
// checkpoint.py, AGPL-3.0, commit 2453070).
import { requestFormat } from "../../gateway/request-fields.mjs";

/** The request field the plugin sets: `{ text: string }`. */
export const FIELD = "carriedForward";

/**
 * A body with the block appended to its first system message: the `messages` of a Chat Completions body, or the
 * `input` items of a Responses body, whose text parts are `input_text`.
 * @param {object} body
 * @param {{ text: string }} field
 * @param {"chat-completions" | "responses"} [format]
 * @returns {object}
 */
export function applyBlock(body, field, format = "chat-completions") {
  const key = format === "responses" ? "input" : "messages";
  const partType = format === "responses" ? "input_text" : "text";
  const messages = Array.isArray(body[key]) ? [...body[key]] : typeof body[key] === "string" ? [{ role: "user", content: body[key] }] : [];
  const at = messages.findIndex((message) => message?.role === "system" || message?.role === "developer");
  if (at < 0) return { ...body, [key]: [{ role: "system", content: field.text }, ...messages] };
  const message = messages[at];
  if (typeof message.content === "string") messages[at] = { ...message, content: message.content ? `${message.content.trimEnd()}\n\n${field.text}` : field.text };
  else messages[at] = { ...message, content: [...(message.content ?? []), { type: partType, text: `\n\n${field.text}` }] };
  return { ...body, [key]: messages };
}

/** @type {import("../../gateway/types.mjs").Transform} */
export const blockTransform = {
  id: "checkpoint-carried-forward",
  applies: (context) => requestFormat(context) !== null && typeof context.fields?.[FIELD]?.text === "string" && context.fields[FIELD].text !== "",
  request: (body, context) => applyBlock(body, context.fields[FIELD], requestFormat(context)),
};
