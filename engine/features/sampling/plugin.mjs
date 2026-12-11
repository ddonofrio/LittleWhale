// The sampling feature's Cordis plugin, at the root. Around every model call (`llm/stream`) it resolves the
// settings of the model the call goes to (rule.mjs) and sets them as the request's `sampling` field, which the
// gateway's request-fields transform writes into the request. It runs on every attempt, so a retried request, and
// a request another model took over, carries the same settings as the first.
import { modelEntry, presetOf } from "../provider-connections/agent-models.mjs";
import { thinkingFor } from "../reasoning/rule.mjs";
import { resolveSampling } from "./rule.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-sampling";

/** The bridge (request fields) and the preset registry (which agent a session runs). */
export const inject = ["littlewhale", "agentPresets"];

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {{ options: Record<string, unknown>, thinkingDefault: string, models: Record<string, import("../provider-connections/agent-models.mjs").ModelEntry[]> }} config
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

  ctx.on("llm/stream", (options, next) => {
    if (options?.sessionId === undefined) return next();
    const id = String(options.sessionId);
    const found = modelEntry(config.models, presets.get(id), options.provider, options.model);
    const { sampling } = resolveSampling({ options: config.options, model: found?.entry.sampling, modelId: String(options.model), thinking: thinkingFor({ effort: options.reasoningEffort ?? null, modelId: String(options.model), thinkingDefault: config.thinkingDefault }) });
    if (Object.keys(sampling).length) ctx.littlewhale.request(id, { sampling });
    return next();
  });
}
