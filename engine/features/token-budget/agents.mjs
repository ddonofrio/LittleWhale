// The per-agent option tables the context features compile and read: compile keys each agent's options by the
// preset its runtime agents are composed on; a plugin looks an agent up by the preset DeepSeek Harness's registry
// says it runs, and falls back to the harness's options for an agent it cannot place. Shared by every context
// feature, so they place agents the same way. Pure but for `presetOf`, which reads the registry.
import { presetIdOf, presetOf } from "../provider-connections/agent-models.mjs";

/**
 * A feature's options for each agent, by preset id, and the harness's own.
 * @param {{ definition: { agents: { id: string }[] }, options: object, optionsFor: (agent: object) => object }} input
 * @returns {{ options: object, agents: Record<string, object> }}
 */
export function optionTable({ definition, options, optionsFor }) {
  return { options: { ...options }, agents: Object.fromEntries(definition.agents.map((agent) => [presetIdOf(agent.id), { ...optionsFor(agent) }])) };
}

/**
 * The options of a runtime agent from a table.
 * @param {{ options: object, agents: Record<string, object> }} table
 * @param {string | undefined} preset  the agent's preset id, when known
 * @returns {object}
 */
export function optionsIn(table, preset) {
  return (preset && table.agents[preset]) || table.options;
}

/**
 * A function that gives a runtime agent's options, remembering each agent's preset.
 * @param {object} ctx  a plugin context injecting `agentPresets`
 * @param {{ options: object, agents: Record<string, object> }} table
 * @returns {(agent: { id: unknown, ctx: unknown }) => object}
 */
export function agentOptions(ctx, table) {
  const presets = new Map();
  return (agent) => {
    const id = String(agent.id);
    let preset = presets.get(id);
    if (!preset) {
      preset = presetOf(ctx, agent);
      if (preset) presets.set(id, preset);
    }
    return optionsIn(table, preset);
  };
}
