// The team family's Cordis plugin, mounted at the root: it turns Team mode on for each new root session, as
// DeepSeek Harness's `agent-team` does with `defaultEnabled: true`, so the team tools and their guidance are
// available from the first step without a user interface to switch them on. The board itself is the platform's
// `agent-team` service; the tools are `tool-agent-team`, in the presets of the agents that have them.

/** Cordis plugin name. */
export const name = "littlewhale-team-mode";

/** The Team service whose mode this plugin sets. */
export const inject = ["agentTeams"];

/**
 * Whether a newly created agent is a root session starting fresh, whose Team mode this plugin turns on. A resumed
 * session keeps the selection its log holds, and a subagent follows its root.
 * @param {{ source: string, origin?: string, enabled: boolean }} input
 * @returns {boolean}
 */
export function turnsOn({ source, origin, enabled }) {
  return source === "startup" && origin !== "subagent" && !enabled;
}

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 */
export function apply(ctx) {
  ctx.on("agent/created", async ({ agent, source, signal }) => {
    const origin = agent.session.header?.origin;
    if (!turnsOn({ source, origin, enabled: origin !== "subagent" && ctx.agentTeams.isEnabled(agent) })) return;
    await ctx.agentTeams.setEnabled(agent, true, signal);
  });
}
