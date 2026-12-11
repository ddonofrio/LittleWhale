// The cost-accounting feature: the tokens and the cost of every model request, from what the provider reported,
// else the runtime's own count, priced at the provider's own figure, else the model's price (the definition's, then
// the runtime's catalog); summed per turn, per agent's session, and per node, with a subagent's carried to its
// parent. The rules are rules.mjs; plugin.mjs records each request in the session log; the host matches each request
// with the gateway's report of it (host/exchanges.mjs).
import { USAGE_FIELD } from "./rules.mjs";

/** The plugin's file URL, as the patch names it. */
export const PLUGIN = new URL("./plugin.mjs", import.meta.url).href;

/**
 * The prices the definition gives its models, by the runtime's route name, then model id; and the provider kind of
 * each route, whose catalog prices the rest.
 * @param {{ providers: { id: string, kind: string }[], agents: { models: { providerId: string, modelId: string, price?: object }[] }[] }} definition
 * @param {Record<string, string>} routes  provider id → the runtime's route name
 * @returns {{ prices: Record<string, Record<string, object>>, kinds: Record<string, string> }}
 */
export function definitionPrices(definition, routes) {
  const prices = {};
  const kinds = {};
  for (const provider of definition.providers ?? []) {
    const route = routes[provider.id];
    if (route) kinds[route] = provider.kind;
  }
  for (const agent of definition.agents ?? []) {
    for (const model of agent.models ?? []) {
      const route = routes[model.providerId];
      if (!route || !model.price) continue;
      prices[route] ??= {};
      prices[route][model.modelId] = { ...model.price };
    }
  }
  return { prices, kinds };
}

export default {
  id: "cost-accounting",
  title: "Cost accounting",
  summary: "The tokens and cost of every model request, per turn, agent, and node, with a subagent's carried to its parent.",
  options: [
    {
      id: "costAccounting",
      kind: "select",
      label: "Count",
      help: "What each model request records: its tokens only, or its tokens and what they cost. A cost is the provider's own figure when it reports one, else the tokens at the model's price: the price the definition gives the model, else the one the runtime's model catalog lists. A model with neither costs nothing and is named as unpriced.",
      choices: [
        { id: "tokens", label: "Tokens", help: "Input, cache reads and writes, output, and reasoning tokens; no cost." },
        { id: "tokens-and-price", label: "Tokens and cost", help: "The tokens, and their cost in US dollars." },
      ],
      presets: { littlewhale: "tokens-and-price", deepseek: "tokens", kilo: "tokens-and-price", unsloth: "tokens" },
      from: {
        deepseek: "token-meter and session-stats: tokens, no money",
        kilo: "getUsage: the provider-reported cost, else the models.dev price (bundled snapshot)",
        unsloth: "usage in the stream (stream_options.include_usage): tokens only",
      },
    },
    {
      id: "childCostToParent",
      kind: "toggle",
      label: "Count a subagent's cost in its parent's",
      help: "When a subagent finishes, what it used since it last finished is added to the agent that launched it, so the lead's turn and the node's total include the work it delegated.",
      presets: { littlewhale: true, deepseek: false, kilo: true, unsloth: false },
      from: { deepseek: "none: each session counts its own", kilo: "the child's cost added to the parent's task message (cost-propagation)", unsloth: "none: no subagents" },
    },
  ],
  behaviors: [
    { id: "cache-split", text: "A request reporting 1000 prompt tokens, 600 of them read from the cache, records 400 input tokens and 600 cache reads.", on: "scripted" },
    { id: "provider-cost", text: "A cost the provider reports is recorded as it is, over the model's price.", on: "scripted" },
    { id: "price-cost", text: "A model priced 1 dollar in and 2 out per million tokens that reads a million tokens and writes none costs 1 dollar.", on: "scripted" },
    { id: "child-once", text: "A subagent's cost is added once to its parent's turn and to the node's total.", on: "scripted" },
    { id: "unpriced", text: "A model with no price costs 0 and is named as unpriced.", on: "scripted" },
    { id: "unreported", text: "A request the provider reports no usage for is counted from the runtime's own count, else the token budget's estimate, and says which.", on: "scripted" },
  ],
  /**
   * The plugin's root row, with the definition's prices.
   * @param {{ definition: object, options: { costAccounting: string, childCostToParent: boolean }, routes: Record<string, string> }} input
   */
  compile({ definition, options, routes = {} }) {
    const { prices, kinds } = definitionPrices(definition, routes);
    return {
      root: [{ id: "littlewhale-cost-accounting", name: PLUGIN, config: { mode: options.costAccounting, childToParent: options.childCostToParent, prices, kinds, field: USAGE_FIELD } }],
    };
  },
};
