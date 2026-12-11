// The reasoning feature's Cordis plugin, at the root. Around every model call (`llm/stream`) it sets the request's
// chat-template arguments: whether to think, when the agent model sets no effort and `thinkingDefault` decides;
// whether to keep past thoughts, when `preserveThinking` is on or off; and the model's context window for the
// window thinking budget (transforms.mjs); and, for an agent whose chat template opens the thought itself, that a
// request that thinks streams reasoning from its first character.
import { modelEntry, presetOf } from "../provider-connections/agent-models.mjs";
import { thinkingFor } from "./rule.mjs";
import { FIELD, OPENED_FIELD } from "./transforms.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-reasoning";

/** The bridge, for the request fields, and the preset registry, for which agent a session runs. */
export const inject = ["littlewhale", "agentPresets"];

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {{ options: { thinkingDefault: string, preserveThinking: string, windowThinkingBudget: boolean }, opened: Record<string, boolean>, models: Record<string, import("../provider-connections/agent-models.mjs").ModelEntry[]> }} config
 *   `opened`: preset id → whether its agent's template opens the thought
 */
export function apply(ctx, config) {
  const { options } = config;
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
    const modelId = String(request.model);
    const effort = request.reasoningEffort ?? null;
    const thinking = thinkingFor({ effort, modelId, thinkingDefault: options.thinkingDefault });
    const templateArguments = {};
    if (effort === null && thinking !== null) templateArguments.enable_thinking = thinking;
    if (options.preserveThinking !== "template") templateArguments.preserve_thinking = options.preserveThinking === "on";
    const fields = {};
    if (Object.keys(templateArguments).length) fields.templateArguments = templateArguments;
    if (options.windowThinkingBudget) {
      const found = modelEntry(config.models, undefined, request.provider, modelId);
      if (found?.entry.contextWindow) fields[FIELD] = { contextWindow: found.entry.contextWindow, thinking };
    }
    if (config.opened[presets.get(String(request.sessionId))] && thinking !== false) fields[OPENED_FIELD] = true;
    if (Object.keys(fields).length) ctx.littlewhale.request(String(request.sessionId), fields);
    return next();
  });
}
