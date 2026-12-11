// Which definition agent, and which of its models, a runtime agent and a model request belong to. Compile builds the
// table (`agentModels`) from the definition and the runtime route of each provider; the plugins of the model
// features look a request up in it (`modelEntry`). Pure functions: the plugins pass in the preset id they read from
// DeepSeek Harness's preset registry. It decides nothing about what to do with a model.

/**
 * One model of an agent as the runtime sees it.
 * @typedef {object} ModelEntry
 * @property {string} provider  the runtime route's name
 * @property {string} providerId  the definition's provider id
 * @property {string} model  the model id
 * @property {string | null} effort  the definition's reasoning effort, or null when it leaves the model's own
 * @property {Record<string, number>} sampling  the definition's sampling settings for this model
 * @property {number | null} contextWindow
 */

/**
 * The preset id of each agent, by agent id: the preset the runtime composes an agent on.
 * @param {string} agentId
 * @returns {string}
 */
export function presetIdOf(agentId) {
  return `lw-${agentId}`;
}

/**
 * Each agent's models, in the definition's order, by preset id.
 * @param {import("../../definition/types.mjs").Definition} definition
 * @param {Record<string, string>} routes  provider id → runtime route name
 * @returns {Record<string, ModelEntry[]>}
 */
export function agentModels(definition, routes) {
  const table = {};
  for (const agent of definition.agents) {
    table[presetIdOf(agent.id)] = agent.models
      .filter((model) => routes[model.providerId])
      .map((model) => ({
        provider: routes[model.providerId],
        providerId: model.providerId,
        model: model.modelId,
        effort: model.effort ?? null,
        sampling: { ...model.sampling },
        contextWindow: model.contextWindow ?? null,
      }));
  }
  return table;
}

/**
 * The entry of a request's model: in the agent's own list when its preset is known, else the first agent's entry
 * for that route and model.
 * @param {Record<string, ModelEntry[]>} table
 * @param {string | undefined} preset
 * @param {string} provider  the runtime route
 * @param {string} model
 * @returns {{ entry: ModelEntry, index: number, models: ModelEntry[] } | null}
 */
export function modelEntry(table, preset, provider, model) {
  const lists = preset && table[preset] ? [table[preset]] : Object.values(table);
  for (const models of lists) {
    const index = models.findIndex((entry) => entry.provider === provider && entry.model === model);
    if (index >= 0) return { entry: models[index], index, models };
  }
  return null;
}

/**
 * The preset an agent runs, as DeepSeek Harness's preset registry records it.
 * @param {{ agentPresets?: { composedPreset(ctx: unknown): string | undefined } }} ctx  a plugin context injecting `agentPresets`
 * @param {{ ctx: unknown }} agent
 * @returns {string | undefined}
 */
export function presetOf(ctx, agent) {
  try {
    return ctx.agentPresets?.composedPreset(agent.ctx);
  } catch {
    return undefined;
  }
}
