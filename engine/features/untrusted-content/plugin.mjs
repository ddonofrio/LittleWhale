// The untrusted-content feature's Cordis plugin, at the root. Around every model call (`llm/stream`) it tells the
// gateway whether the calling agent's markup is neutralized (the request field `neutralizeControlMarkup`), since
// the option may differ per agent; the transform does the work.
import { presetOf } from "../provider-connections/agent-models.mjs";
import { FIELD } from "./transforms.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-untrusted-content";

/** The bridge, for the request field, and the preset registry, for which agent a session runs. */
export const inject = ["littlewhale", "agentPresets"];

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {{ byPreset: Record<string, boolean>, fallback: boolean }} config  preset id → whether that agent's markup is neutralized
 */
export function apply(ctx, config) {
  /** The preset of each session, learned when its agent prepares a request. */
  const presets = new Map();
  ctx.on("agent/request", (payload, next) => {
    const preset = presetOf(ctx, payload.agent);
    if (preset) presets.set(String(payload.agent.id), preset);
    return next();
  });
  ctx.on("session/disposed", (session) => presets.delete(String(session?.id)));
  ctx.on("llm/stream", (request, next) => {
    if (request?.sessionId === undefined) return next();
    const preset = presets.get(String(request.sessionId));
    const on = preset !== undefined && Object.hasOwn(config.byPreset, preset) ? config.byPreset[preset] : config.fallback;
    ctx.littlewhale.request(String(request.sessionId), { [FIELD]: on });
    return next();
  });
}
