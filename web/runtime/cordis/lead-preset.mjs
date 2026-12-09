// A Cordis plugin of LittleWhale's own: every root agent the SDK creates joins the harness's lead preset, so the
// lead agent of a harness runs with its own persona and tools. DeepSeek Harness's SDK server creates root agents
// without a preset; children of the subagent tool join theirs through the tool's own preset selection.

/** Cordis plugin name. */
export const name = "littlewhale-lead-preset";

/** The preset registry this plugin selects from. */
export const inject = ["agentPresets", "agents"];

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {{ preset: string }} config  the preset root agents join
 */
export function apply(ctx, config) {
  ctx.on("agent/created", async ({ agent }) => {
    // An agent that already runs a preset, such as a subagent, keeps it.
    if (ctx.agentPresets.composedPreset(agent.ctx) !== undefined) return;
    // A resumed session that has already run turns cannot select again; its log keeps the preset it ran, so the
    // agent is composed with that preset again and the conversation goes on with the same persona and tools.
    const boundary = ctx.agents.turnBoundaryOf(agent.session);
    if (boundary.openTurnStartSeq !== null || boundary.lastTurn > 0) {
      await ctx.agentPresets.recompose(agent.ctx, ctx.agentPresets.presetForSession(agent.session) ?? config.preset);
      return;
    }
    await ctx.agentPresets.select(agent, config.preset);
  });
}
