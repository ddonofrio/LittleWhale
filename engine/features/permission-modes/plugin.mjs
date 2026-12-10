// The permission-modes feature's Cordis plugin, at the root of a node. It provides the `littlewhalePermissionModes`
// service, which the permission-rules feature reads: each agent's mode and its base table (rule.mjs). A session's
// mode is its agent's, unless the client changed it with the `permission-mode` command, which this plugin answers
// when `sessionModeOverride` is on: the change is a record in the session's log, folded by a projection, so it holds
// from the next tool call and when the session is resumed.
import { presetOf } from "../provider-connections/agent-models.mjs";
import { importDsh } from "../../runtime/dsh.mjs";
import { baseTable, foldMode, MODES } from "./rule.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-permission-modes";

/** The bridge, the session projections, the live agents, and the presets, to know whose call it is. */
export const inject = ["littlewhale", "sessionProjections", "agents", "agentPresets"];

/** The record type of this feature's entries in a session log. */
export const RECORD = "plugin:littlewhale/permission-modes";

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {{ agents: Record<string, { agentId: string, mode: string, tools: Record<string, object> }>, override: boolean }} config
 */
export async function apply(ctx, config) {
  const { appendPluginRecord, pluginRecordOf } = await importDsh("core/session/lib/index.js");
  const modes = await ctx.sessionProjections.register({
    key: "littlewhalePermissionMode",
    stateVersion: 1,
    stateSchema: { parse: (value) => (value === null || MODES.includes(value) ? value : null) },
    init: () => null,
    apply: (state, event) => foldMode(state, pluginRecordOf(event) ?? null, RECORD),
  });

  const entryOf = (agent) => config.agents[presetOf(ctx, agent)] ?? null;
  const modeOf = (agent) => modes.stateOf(agent.session) ?? entryOf(agent)?.mode ?? "ask";

  const stop = ctx.littlewhale.command("permission-mode", ({ session, mode }) => {
    if (!config.override) throw Object.assign(new Error("This harness does not let the client change the permission mode (sessionModeOverride is off)."), { code: "REFUSED" });
    if (!MODES.includes(mode)) throw Object.assign(new Error(`The permission mode must be one of ${MODES.join(", ")}.`), { code: "INVALID_REQUEST" });
    const agent = ctx.agents.get(String(session));
    if (!agent) throw Object.assign(new Error(`No live agent has the session "${session}".`), { code: "UNKNOWN_SESSION" });
    appendPluginRecord(agent.session, RECORD, { kind: "mode", mode });
    return { session: String(session), mode };
  });
  ctx.effect(() => stop, "littlewhale-permission-modes.command");

  ctx.provide("littlewhalePermissionModes", {
    /**
     * An agent's mode now: its session's, as the client last set it, else its agent's.
     * @param {{ session: object, ctx: object }} agent
     * @returns {string}
     */
    modeOf,
    /**
     * An agent's base table now.
     * @param {{ session: object, ctx: object }} agent
     * @returns {{ permission: string, pattern: string, action: string, source: string }[]}
     */
    tableFor(agent) {
      return baseTable(modeOf(agent), entryOf(agent)?.tools ?? {});
    },
  });
}
