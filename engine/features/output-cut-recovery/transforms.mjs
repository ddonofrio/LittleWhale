// The output-cut-recovery feature's gateway transform: a request the plugin marks as the retry of a cut thought
// goes out with thinking off. It runs after the request-fields transform and after the reasoning feature's
// transforms, so it wins over whatever they set: thinking left on, the retry would be cut the same way.
import { isChatCompletions } from "../../gateway/request-fields.mjs";

/** The request field the plugin sets on a retry of a cut thought: `{ thinking: false }`. */
export const FIELD = "outputCutRecovery";

/**
 * Turn thinking off in a Chat Completions body: the chat-template argument local servers read, and no thinking
 * budget or reasoning effort. OpenRouter reads its own `reasoning` object, which it is given on its routes.
 * @param {Record<string, any>} body  changed in place
 * @param {{ openrouter?: boolean }} [route]
 * @returns {Record<string, any>}
 */
export function thinkingOff(body, { openrouter = false } = {}) {
  body.chat_template_kwargs = { ...(body.chat_template_kwargs ?? {}), enable_thinking: false };
  delete body.thinking_budget_tokens;
  delete body.thinking_token_budget;
  delete body.reasoning_effort;
  if (openrouter || (body.reasoning && typeof body.reasoning === "object")) body.reasoning = { enabled: false };
  return body;
}

/**
 * The transform: thinking off on the requests the plugin marked.
 * @param {string[]} [openrouterRoutes]  the routes of the definition's OpenRouter providers
 * @returns {import("../../gateway/types.mjs").Transform}
 */
export function thinkingOffTransform(openrouterRoutes = []) {
  return {
    id: "output-cut-recovery-thinking-off",
    applies: (context) => isChatCompletions(context) && context.fields?.[FIELD]?.thinking === false,
    request: (body, context) => thinkingOff(body, { openrouter: openrouterRoutes.includes(context?.route) }),
  };
}
