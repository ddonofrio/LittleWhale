// A Cordis plugin of LittleWhale's own: every root agent the SDK creates joins the harness's lead preset, so the
// lead agent of a harness runs with its own persona and tools. DeepSeek Harness's SDK server creates root agents
// without a preset; children of the subagent tool join theirs through the tool's own preset selection.

/** Cordis plugin name. */
export const name = "littlewhale-lead-preset";

/** The preset registry this plugin selects from. */
export const inject = ["agentPresets"];

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {{ preset: string }} config  the preset root agents join
 */
export function apply(ctx, config) {
  ctx.on("agent/created", async ({ agent }) => {
    // An agent that already runs a preset, such as a subagent, keeps it.
    if (ctx.agentPresets.composedPreset(agent.ctx) !== undefined) return;
    await ctx.agentPresets.select(agent, config.preset);
  });
}
