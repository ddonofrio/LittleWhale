// The summary-compaction gateway transform: Unsloth Studio's acknowledgement, an assistant message right after the
// summary user message, added when the request is built (DECISIONS C4), on an OpenAI Chat Completions request (the
// request field `summaryAck`). The text is Unsloth Studio's `SUMMARY_ACK` (studio/backend/core/inference/
// cloud_compaction.py, AGPL-3.0, commit 2453070).
import { isChatCompletions } from "../../gateway/request-fields.mjs";

/** The request field the plugin sets: `{ header: string, text: string }`. */
export const FIELD = "summaryAck";

const textOf = (content) => (typeof content === "string" ? content : Array.isArray(content) ? content.map((part) => part?.text ?? "").join("") : "");

/**
 * A Chat Completions body with the acknowledgement after each user message that starts with the summary header.
 * @param {object} body
 * @param {{ header: string, text: string }} field
 * @returns {object}
 */
export function applyAck(body, field) {
  const source = body.messages ?? [];
  const messages = [];
  source.forEach((message, index) => {
    messages.push(message);
    const next = source[index + 1];
    if (message?.role === "user" && textOf(message.content).startsWith(field.header) && !(next?.role === "assistant" && textOf(next.content) === field.text)) {
      messages.push({ role: "assistant", content: field.text });
    }
  });
  return messages.length === source.length ? body : { ...body, messages };
}

/** @type {import("../../gateway/types.mjs").Transform} */
export const ackTransform = {
  id: "summary-ack",
  applies: (context) => isChatCompletions(context) && typeof context.fields?.[FIELD]?.header === "string",
  request: (body, context) => applyAck(body, context.fields[FIELD]),
};
