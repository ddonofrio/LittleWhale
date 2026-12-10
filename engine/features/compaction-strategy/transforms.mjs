// The compaction-strategy gateway transform: the request-time half of middle-out (R6), on an OpenAI Chat Completions
// request whose agent clips the middle out (the request field `middleOut`). Two user messages that touch are merged
// into one, a long thought is clipped to its two ends, and, once a clip ran, the reply is capped. Ported from Unsloth
// Studio (AGPL-3.0, commit 2453070), studio/backend/routes/inference.py `_truncate_middle_messages` (the seam
// merge), `_clip_reasoning_contents`, and `_apply_overflow_truncation` (the reply cap).
import { isChatCompletions } from "../../gateway/request-fields.mjs";
import { CLIP_ROUNDS, clipMiddle } from "./rules.mjs";

/** The request field the plugin sets: `{ cap: number | null }`. */
export const FIELD = "middleOut";

/** Whether a wire message is a user message. */
const isUser = (message) => message?.role === "user";

/**
 * The text content of two wire user messages, joined.
 * @param {unknown} a
 * @param {unknown} b
 */
function joinContent(a, b) {
  if (typeof a === "string" && typeof b === "string") return `${a}\n\n${b}`;
  const parts = (content) => (typeof content === "string" ? [{ type: "text", text: content }] : Array.isArray(content) ? content : []);
  return [...parts(a), { type: "text", text: "\n\n" }, ...parts(b)];
}

/**
 * A Chat Completions body with middle-out's request-time rules applied.
 * @param {object} body
 * @param {{ cap: number | null }} field
 * @returns {object}
 */
export function applyMiddleOut(body, field) {
  const messages = [];
  for (const message of body.messages ?? []) {
    const last = messages.at(-1);
    if (isUser(message) && isUser(last)) messages[messages.length - 1] = { ...last, content: joinContent(last.content, message.content) };
    else if (message?.role === "assistant") {
      let next = message;
      for (const key of ["reasoning_content", "reasoning"]) {
        const text = typeof next[key] === "string" ? clipMiddle(next[key], CLIP_ROUNDS[1]) : null;
        if (text !== null) next = { ...next, [key]: text };
      }
      messages.push(next);
    } else messages.push(message);
  }
  const out = { ...body, messages };
  if (Number.isInteger(field?.cap)) {
    const key = "max_completion_tokens" in body ? "max_completion_tokens" : "max_tokens";
    out[key] = Math.min(body[key] ?? field.cap, field.cap);
  }
  return out;
}

/** @type {import("../../gateway/types.mjs").Transform} */
export const middleOutTransform = {
  id: "compaction-middle-out",
  applies: (context) => isChatCompletions(context) && context.fields?.[FIELD] !== undefined,
  request: (body, context) => applyMiddleOut(body, context.fields[FIELD]),
};
