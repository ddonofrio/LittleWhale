// The untrusted-content feature's gateway transform: before a Chat Completions request leaves, the control markup in
// its messages is neutralized (markup.mjs). The session log keeps the text as it was; only the request changes. It
// applies to a request whose agent has the option on, as the plugin tells it through a request field, and to a
// request no agent labels when the node's own value is on.
import { isChatCompletions } from "../../gateway/request-fields.mjs";
import { neutralizeMessages } from "./markup.mjs";

/** The request field the plugin sets on each agent's requests: whether that agent's markup is neutralized. */
export const FIELD = "neutralizeControlMarkup";

/**
 * The transform.
 * @param {boolean} fallback  the node's value, for requests no agent labels
 * @returns {import("../../gateway/types.mjs").Transform}
 */
export function neutralizeTransform(fallback) {
  return {
    id: "untrusted-content",
    applies: (context) => isChatCompletions(context) && (typeof context.fields?.[FIELD] === "boolean" ? context.fields[FIELD] : fallback),
    request(body) {
      const { messages, changed } = neutralizeMessages(body.messages);
      if (changed) body.messages = messages;
      return body;
    },
  };
}
