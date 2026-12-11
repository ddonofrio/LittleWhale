// The background-jobs feature's Cordis plugin, at the root of a node, mounted only when some agent is given terminal
// tools without `terminals`: each such agent, as it is created, has the terminal tools taken from its tool registry,
// so the model is not offered them and a call is refused as an unknown tool. The job limit and the wake on a job's
// end are configuration of DeepSeek Harness's own rows (feature.mjs, the jobs family).
import { agentOptions } from "../token-budget/agents.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-background-jobs";

/** The presets, to know which agent a new one is. */
export const inject = ["agentPresets"];

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {{ table: { options: object, agents: Record<string, object> }, tools: string[] }} config
 */
export function apply(ctx, config) {
  const optionsOf = agentOptions(ctx, config.table);
  ctx.on("agent/created", ({ agent }) => {
    if (optionsOf(agent).terminals) return;
    for (const tool of config.tools) {
      try {
        agent.ctx.tools.restrict({ deny: [tool] });
      } catch {
        // Nothing registered the tool for this agent.
      }
    }
  });
}
