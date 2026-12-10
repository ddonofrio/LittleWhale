// The reasoning feature's gateway transforms: the window thinking budget, written into a request as
// `thinking_budget_tokens`, and the split of a thought written inline in an answer's text into the answer's
// reasoning (`reasoning_content`), for servers without a reasoning parser. Both work on Chat Completions. The split
// holds back only what could still become a tag, so the answer streams as it comes.
import { isChatCompletions } from "../../gateway/request-fields.mjs";
import { createThinkSplitter, estimatePromptTokens, splitThink, windowBudget } from "./rule.mjs";

/** The note the client gets when a thought written inline was moved to the reasoning. */
export const INLINE_NOTE = "The model wrote its thinking inside the answer's text; the gateway moved it to the reasoning.";

/** The request field the plugin sets for the window budget: `{ contextWindow, thinking }`. */
export const FIELD = "reasoning";

/** The request field the plugin sets when the agent's chat template opens the thought itself. */
export const OPENED_FIELD = "thoughtOpened";

/**
 * The window thinking budget, on requests to the providers in `providers` (those no catalog describes: local
 * servers that take a budget).
 * @param {Set<string>} providers  provider ids
 * @returns {import("../../gateway/types.mjs").Transform}
 */
export function windowBudgetTransform(providers) {
  return {
    id: "reasoning-window-budget",
    applies: (context) => providers.has(context.route) && isChatCompletions(context) && Boolean(context.fields?.[FIELD]?.contextWindow) && context.fields[FIELD].thinking !== false,
    request(body, context) {
      const maxTokens = body.max_tokens ?? body.max_completion_tokens ?? null;
      const budget = windowBudget({ contextWindow: context.fields[FIELD].contextWindow, promptTokens: estimatePromptTokens(body), maxTokens });
      if (budget !== null) body.thinking_budget_tokens = budget;
      return body;
    },
  };
}

/**
 * The split of a leading thought written in an answer's text.
 * @returns {import("../../gateway/types.mjs").Transform}
 */
export function inlineThinkTransform() {
  return {
    id: "reasoning-inline-think",
    applies: (context) => isChatCompletions(context),
    response(body, context) {
      const message = body?.choices?.[0]?.message;
      if (!message || typeof message.content !== "string") return body;
      const { reasoning, content, split } = splitThink(message.content, { opened: context.fields?.[OPENED_FIELD] === true });
      if (!split) return body;
      message.content = content;
      message.reasoning_content = (message.reasoning_content ?? "") + reasoning;
      context.note(INLINE_NOTE);
      return body;
    },
    stream(context) {
      const splitter = createThinkSplitter({ opened: context.fields?.[OPENED_FIELD] === true });
      let last = null;
      let noted = false;
      const apply = (payload, part) => {
        const delta = payload.choices[0].delta ?? (payload.choices[0].delta = {});
        if (part.content) delta.content = part.content;
        else delete delta.content;
        if (part.reasoning) delta.reasoning_content = (delta.reasoning_content ?? "") + part.reasoning;
        if (splitter.split() && !noted) {
          noted = true;
          context.note(INLINE_NOTE);
        }
        return payload;
      };
      return {
        chunk(payload) {
          const choice = payload?.choices?.[0];
          if (!choice) return payload;
          last = payload;
          const text = typeof choice.delta?.content === "string" ? choice.delta.content : "";
          const part = text ? splitter.feed(text) : { reasoning: "", content: "" };
          if (choice.finish_reason) {
            const rest = splitter.end();
            return apply(payload, { reasoning: part.reasoning + rest.reasoning, content: part.content + rest.content });
          }
          return text ? apply(payload, part) : payload;
        },
        end() {
          const rest = splitter.end();
          if (!rest.reasoning && !rest.content) return [];
          const base = last ?? { id: "littlewhale-think", object: "chat.completion.chunk", created: 0, model: context.model };
          return [apply({ id: base.id, object: base.object, created: base.created, model: base.model, choices: [{ index: 0, delta: {}, finish_reason: null }] }, rest)];
        },
      };
    },
  };
}
