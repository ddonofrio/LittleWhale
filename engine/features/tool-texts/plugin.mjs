// The tool-texts feature's Cordis plugin, at the root. Around each model request of an agent that has texts of its
// own (`llm/stream`, no purpose), it sets the request field `toolTexts` to the agent's preset id, so the gateway's
// transform (transforms.mjs) rewrites that request's tool list. It changes no tool and registers none.
import { presetOf } from "../provider-connections/agent-models.mjs";
import { FIELD } from "./transforms.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-tool-texts";

/** The bridge (request fields), the preset registry and the agents (a request's agent and its preset). */
export const inject = ["littlewhale", "agentPresets", "agents"];

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {{ presets: string[] }} config  the preset ids of the agents that have texts of their own
 */
export function apply(ctx, config) {
  const own = new Set(config.presets);
  /** Each runtime agent's preset, by its session id (the request's), once known; dropped on `agent/disposed`. */
  const presets = new Map();
  ctx.on("agent/disposed", ({ agent }) => presets.delete(String(agent?.session?.id ?? agent?.id)));
  ctx.on("llm/stream", (options, next) => {
    if (options?.purpose !== undefined || options?.sessionId === undefined) return next();
    const id = String(options.sessionId);
    const agent = ctx.agents.get(options.sessionId);
    let preset = presets.get(id);
    if (!preset && agent) {
      preset = presetOf(ctx, agent);
      if (preset) presets.set(id, preset);
    }
    if (preset && own.has(preset)) ctx.littlewhale.request(id, { [FIELD]: preset });
    return next();
  });
}
