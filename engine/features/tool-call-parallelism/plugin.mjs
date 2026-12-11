// The tool-call-parallelism feature's Cordis plugin, at the root: under `oneCallPerStep`, for the agents whose
// preset has it on, every call of a step after the first is refused before it runs, with Unsloth Studio's note
// (rule.mjs). The refusal is the call's result, so the next request holds every call paired with a result. The
// limit on calls at once is not here: it is a setting of each agent's tool executor.
import { presetOf } from "../provider-connections/agent-models.mjs";
import { callIndex, runsAlone, skippedText } from "./rule.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-tool-call-parallelism";

/** The tool registry, whose pre-execute hook this plugin joins, and the presets, to know whose step it is. */
export const inject = ["tools", "agentPresets"];

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {{ oneCallPerStep: Record<string, boolean> }} config  preset id → whether its agents run one call a step
 */
export function apply(ctx, config) {
  const alone = config.oneCallPerStep ?? {};
  ctx.on("tools/pre-execute", async (exec, next) => {
    if (exec.parent !== undefined || !exec.agent) return next();
    if (!alone[presetOf(ctx, exec.agent)]) return next();
    if (runsAlone(callIndex(exec.agent.session.deriveMessages(), exec.callId))) return next();
    return { kind: "deny", reason: skippedText(exec.name, exec.arguments) };
  });
}
