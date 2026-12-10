// The token-budget feature: how the engine measures an agent's prompt in tokens, and how much of the context
// window the prompt may use once the reply's share is kept free. It provides the measurement the compaction
// features decide with, and records the measurement of every request. The estimators are estimate.mjs, the
// budget and anchoring rules budget.mjs, the session log index log.mjs; plugin.mjs applies them in the runtime.
import { ESTIMATORS } from "./estimate.mjs";
import { optionTable } from "./agents.mjs";

/**
 * The models whose window nobody declared: a model of a provider the runtime has no catalog for (its route is
 * LittleWhale's own, `lw-<provider id>`), with no contextWindow in the definition. DeepSeek Harness gives such a
 * model a default window of its own; the engine treats it as unknown. Each as "<route>\n<model id>".
 * @param {{ agents: { models?: { providerId: string, modelId: string, contextWindow?: number }[] }[] }} definition
 * @param {Record<string, string>} routes  provider id → runtime route
 * @returns {string[]}
 */
export function undeclaredModels(definition, routes) {
  const out = new Set();
  for (const agent of definition.agents) {
    for (const model of agent.models ?? []) {
      const route = routes[model.providerId];
      if (route?.startsWith("lw-") && !model.contextWindow) out.add(`${route}\n${model.modelId}`);
    }
  }
  return [...out];
}

/** The plugin's file URL, as the patch names it. */
export const PLUGIN = new URL("./plugin.mjs", import.meta.url).href;

export default {
  id: "token-budget",
  title: "Token budget",
  summary: "How a prompt is measured in tokens, and how much of the context window it may use once the reply's share is kept free.",
  options: [
    {
      id: "tokenEstimator",
      kind: "select",
      perAgent: true,
      label: "Token estimate",
      help: "How text is counted in tokens when the provider has not reported a count. Dense counts code, non-Latin scripts, and base64 higher, so a small window is not overrun.",
      choices: [
        { id: ESTIMATORS[0], label: "Plain", help: "Four characters a token (DeepSeek Harness)." },
        { id: ESTIMATORS[1], label: "Padded", help: "Four characters a token, times 1.3 (Kilo Code)." },
        { id: ESTIMATORS[2], label: "Dense", help: "A token for each non-Latin character, two characters a token in long unbroken runs, four elsewhere (Unsloth Studio)." },
      ],
      presets: { littlewhale: "dense", deepseek: "plain", kilo: "padded", unsloth: "dense" },
      from: { deepseek: "token-meter: chars/4 + 4 per block + 4 per role", kilo: "Token.estimate ×1.3 (compaction-chunks.ts)", unsloth: "estimate_messages_tokens_conservative" },
    },
    {
      id: "reserveMaxTokens",
      kind: "number",
      min: 0,
      max: 1000000,
      unlimited: true,
      perAgent: true,
      advanced: true,
      label: "Most tokens kept for the reply",
      help: "The reply's share of the window is the model's output limit, at most this many tokens. No limit leaves it to the percentage below.",
      presets: { littlewhale: null, deepseek: null, kilo: 20000, unsloth: null },
      from: { deepseek: "the request's maxTokens", kilo: "compaction.reserved ?? min(20000, maxOutput)", unsloth: "prompt_budget: max_tokens or the window" },
    },
    {
      id: "reserveMaxPercent",
      kind: "slider",
      min: 0,
      max: 100,
      perAgent: true,
      advanced: true,
      label: "Most of the window kept for the reply (%)",
      help: "The reply's share of the window is at most this percentage of it. Small local models often declare an output limit as large as the window, which would leave the prompt nothing.",
      presets: { littlewhale: 25, deepseek: 100, kilo: 100, unsloth: 25 },
      from: { deepseek: "no cap", kilo: "no cap", unsloth: "prompt_budget: min(max_tokens, ctx // 4)" },
    },
    {
      id: "assumedContextWindow",
      kind: "number",
      min: 1024,
      max: 10000000,
      unlimited: true,
      perAgent: true,
      label: "Assumed context window",
      help: "The window to measure against when the model does not declare one. No limit assumes none: the agent's context is then never compacted automatically, and the user is told once.",
      presets: { littlewhale: 8192, deepseek: null, kilo: null, unsloth: 32768 },
      from: { deepseek: "TargetPressureConfigError: no compaction", kilo: "limit.context 0 disables compaction", unsloth: "the UI sends 32768 for connections" },
    },
  ],
  behaviors: [
    { id: "estimators-price", text: "Without a reported usage, plain prices 400 ASCII characters as 100 tokens plus 8 of framing, dense prices 400 CJK characters as 400 and a 400-character base64 run as 200, and padded is plain times 1.3.", on: "scripted" },
    { id: "anchored-on-usage", text: "After a request whose usage is reported, the next measurement is that usage plus the estimate of what was added after it.", on: "scripted" },
    { id: "route-change-drops-anchor", text: "A request to another model, or with other tools, is measured by a full estimate.", on: "scripted" },
    { id: "reserve-and-budget", text: "The reply's share is the output limit capped by reserveMaxTokens and reserveMaxPercent of the window, and the prompt budget is the rest.", on: "scripted" },
    { id: "image-price", text: "An image the route does not price counts 1024 tokens.", on: "scripted" },
    { id: "unknown-window", text: "An agent whose model declares no window and who assumes none is told once that it is not compacted automatically; with an assumed window it is measured against that.", on: "scripted" },
    { id: "request-recorded", text: "Every request of an agent records its window, reserve, budget, measurement, and whether the measurement is anchored on usage.", on: "scripted" },
  ],
  /**
   * The root row of the plugin, with each agent's options.
   * @param {{ definition: object, options: object, optionsFor: (agent: object) => object }} input
   */
  compile({ definition, options, optionsFor, routes = {} }) {
    return { root: [{ id: "littlewhale-token-budget", name: PLUGIN, config: { table: optionTable({ definition, options, optionsFor }), undeclared: undeclaredModels(definition, routes) } }] };
  },
};
