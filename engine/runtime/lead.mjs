// Every root agent the SDK creates joins the lead's preset, so the lead runs with its own persona and tools.
// DeepSeek Harness's SDK server creates root agents without a preset. A resumed session that has run turns keeps
// the preset its log records. Ported from web/runtime/cordis/lead-preset.mjs.

/** Cordis plugin name. */
export const name = "littlewhale-lead";

/** The preset registry this plugin selects from, and the agents whose turns it reads. */
export const inject = ["agentPresets", "agents"];

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {{ preset: string }} config  the preset root agents join
 */
export function apply(ctx, config) {
  ctx.on("agent/created", async ({ agent }) => {
    // An agent that already runs a preset, such as a subagent, keeps it.
    if (ctx.agentPresets.composedPreset(agent.ctx) !== undefined) return;
    // A resumed session that has run turns cannot select again: it is composed again with the preset its log names.
    const boundary = ctx.agents.turnBoundaryOf(agent.session);
    if (boundary.openTurnStartSeq !== null || boundary.lastTurn > 0) {
      await ctx.agentPresets.recompose(agent.ctx, ctx.agentPresets.presetForSession(agent.session) ?? config.preset);
      return;
    }
    await ctx.agentPresets.select(agent, config.preset);
  });
}
