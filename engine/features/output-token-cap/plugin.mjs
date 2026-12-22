// The output-token-cap feature's Cordis plugin, at the root. Around every request an agent's loop makes
// (`llm/stream`, no purpose), it works out the reply's cap (rule.mjs) from the option, the model's output limit,
// and the room the prompt leaves in the window, and sets it as the request's `maxTokens` field, which the gateway
// writes over the adapter's own limit; with no cap the field is null, which removes that limit. The room is the
// token-budget feature's measurement when it is mounted, and otherwise an estimate against the window the definition
// or the model's catalog declares. It provides `littlewhaleOutputTokenCap.last(session)`, the cap of a session's
// latest request, for output-cut-recovery to tell a reply the cap cut from one the window cut.
import { modelLimits } from "./models.mjs";
import { capIsRoom, capOf, estimatedRoom } from "./rule.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-output-token-cap";

/** The bridge, for request fields; the model runtime, for model limits; the agents, for a request's agent. */
export const inject = ["littlewhale", "llm", "agents"];

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {{ maxOutputTokens: number | null, models: Record<string, { contextWindow: number | null, maxOutput: number | null, catalog: boolean }> }} config
 */
export function apply(ctx, config) {
  /** The cap of each session's latest request, and whether it is only the window's room, by session id. */
  const last = new Map();
  ctx.on("session/disposed", (session) => last.delete(String(session?.id)));

  /** The room the request's prompt leaves: the token budget's, or an estimate. */
  async function roomOf(agent, options, window) {
    const budget = ctx.get("littlewhaleTokenBudget");
    if (budget?.reply && agent) {
      try {
        return (await budget.reply(agent, options, options.signal)).room;
      } catch {
        // Fall through to the estimate.
      }
    }
    return estimatedRoom({ window, messages: options.messages, tools: options.tools });
  }

  ctx.on("llm/stream", (options, next) => {
    if (options?.purpose !== undefined || options?.sessionId === undefined) return next();
    const session = String(options.sessionId);
    return (async function* () {
      try {
        const { modelLimit, window, catalog } = await modelLimits(ctx.llm, config.models, options);
        const room = await roomOf(ctx.agents.get(options.sessionId), options, window);
        const input = { option: config.maxOutputTokens, modelLimit, catalog, room };
        const cap = capOf(input);
        last.set(session, { cap, isRoom: capIsRoom(input) });
        ctx.littlewhale.request(session, { maxTokens: cap });
      } catch (error) {
        process.stderr.write(`littlewhale-output-token-cap: could not cap a reply: ${error?.message ?? error}\n`);
      }
      yield* next();
    })();
  });

  ctx.provide("littlewhaleOutputTokenCap", {
    /**
     * The cap of a session's latest request, or null when none was set.
     * @param {string | number} session  a session id
     * @returns {number | null}
     */
    last: (session) => last.get(String(session))?.cap ?? null,
    /**
     * Whether that cap was only the room the prompt left in the window, lower than any limit of the reply's own.
     * @param {string | number} session  a session id
     * @returns {boolean}
     */
    isRoom: (session) => last.get(String(session))?.isRoom ?? false,
  });
}
