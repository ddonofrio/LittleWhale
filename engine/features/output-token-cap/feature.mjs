// The output-token-cap feature: the most tokens one reply of an agent may take. The engine sets it on the wire for
// every request an agent's loop makes, replacing the limit DeepSeek Harness's adapter writes (the window less its
// own estimate less 4096 tokens, which starves replies on small windows). The rule is rule.mjs; plugin.mjs applies
// it through the gateway's `maxTokens` request field.

/** The plugin's file URL, as the patch names it. */
export const PLUGIN = new URL("./plugin.mjs", import.meta.url).href;

/**
 * What the definition says of each model's window and output limit, by runtime route and model id. A model of a
 * provider with no catalog (its route is LittleWhale's own, `lw-<provider>`) whose definition gives no value gets a
 * default from DeepSeek Harness; the feature treats that value as unknown.
 * @param {{ agents: { models?: { providerId: string, modelId: string, contextWindow?: number, maxOutput?: number }[] }[] }} definition
 * @param {Record<string, string>} routes  provider id → runtime route
 * @returns {Record<string, { contextWindow: number | null, maxOutput: number | null, catalog: boolean }>}  keyed "<route>\n<model id>"
 */
export function declaredModels(definition, routes) {
  const table = {};
  for (const agent of definition.agents) {
    for (const model of agent.models ?? []) {
      const route = routes[model.providerId];
      if (!route) continue;
      table[`${route}\n${model.modelId}`] = { contextWindow: model.contextWindow ?? null, maxOutput: model.maxOutput ?? null, catalog: !route.startsWith("lw-") };
    }
  }
  return table;
}

export default {
  id: "output-token-cap",
  title: "Reply length",
  summary: "The most tokens one reply may take: the option, the model's own limit, or the room the prompt leaves in the window, whichever is least.",
  options: [
    {
      id: "maxOutputTokens",
      kind: "number",
      min: 256,
      max: 1000000,
      unlimited: true,
      label: "Longest reply (tokens)",
      help: "The most tokens one reply may take, thinking included. A model whose own limit is lower, or a prompt that leaves less room in the window, caps it lower. No limit sends none to a server of your own, which then writes until the model ends or the window is full; an online provider LittleWhale has a catalog of is sent the model's own limit. Small models that run past 8192 tokens are usually looping, and a long reply takes room the context needs.",
      presets: { littlewhale: 8192, deepseek: null, kilo: 32000, unsloth: 8192 },
      from: {
        deepseek: "the model's maxTokens (pi-ai's defaultMaxTokens)",
        kilo: "min(the model's output limit, 32000)",
        unsloth: "Max Tokens, 8192 in Studio's interface",
      },
    },
  ],
  behaviors: [
    { id: "option-caps", text: "A request's max_tokens on the wire is the option when the option is below the model's output limit and the room the prompt leaves, in place of the adapter's own limit.", on: "scripted" },
    { id: "model-limit-lower", text: "When the model's declared output limit is below the option, max_tokens is the model's limit.", on: "scripted" },
    { id: "model-limit-choice", text: "With no limit chosen, max_tokens for a model of a catalog's provider is the model's declared output limit.", on: "scripted" },
    { id: "no-limit-sends-none", text: "With no limit chosen, a request to a provider no catalog describes, such as a local server, carries no reply limit: neither the adapter's nor the one the model's listing declares.", on: "scripted" },
    { id: "room-lower", text: "When the prompt leaves less room in the window than the cap, max_tokens is that room, as the token budget measures it when that feature is mounted.", on: "scripted" },
  ],
  /**
   * The plugin's root row.
   * @param {{ definition: object, options: { maxOutputTokens: number | null }, routes: Record<string, string> }} input
   */
  compile({ definition, options, routes }) {
    return { root: [{ id: "littlewhale-output-token-cap", name: PLUGIN, config: { maxOutputTokens: options.maxOutputTokens, models: declaredModels(definition, routes) } }] };
  },
};
