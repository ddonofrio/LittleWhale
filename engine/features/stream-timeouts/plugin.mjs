// The stream-timeouts feature's Cordis plugin, at the root. It owns the retries of a stalled answer: on
// `agent/request-error`, registered before the other listeners, it retries a stall until `stallRetries` stalls of
// the step were retried and then ends the turn, without handing the stall to model-request-retry. Every other
// failure goes on down the chain. Each decision is a `plugin:littlewhale/stream-timeouts` record.
import { importDsh } from "../../runtime/dsh.mjs";
import { decideStall, isStall } from "./rule.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-stream-timeouts";

/** The record type of this feature's entries in a session log. */
export const RECORD = "plugin:littlewhale/stream-timeouts";

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {{ stallRetries: number | null }} config
 */
export async function apply(ctx, config) {
  const { appendPluginRecord } = await importDsh("core/session/lib/index.js");
  /** Stalls retried in the current step, by session id. */
  const stalls = new Map();
  ctx.on("session/event", (session, event) => {
    if (event?.type === "step/start" || event?.type === "turn/end") stalls.delete(String(session.id));
  });
  ctx.on("session/disposed", (session) => stalls.delete(String(session?.id)));

  ctx.on("agent/request-error", async (payload, next) => {
    const { agent, turn, step, failure, signal } = payload;
    if (!isStall(failure)) return next();
    if (signal.aborted) return undefined;
    const id = String(agent.id);
    const retries = stalls.get(id) ?? 0;
    const decision = decideStall({ retries, stallRetries: config.stallRetries });
    const data = { kind: decision.kind, turn, step, retry: retries + 1, stallRetries: config.stallRetries, ...(decision.reason ? { reason: decision.reason } : {}), message: String(failure.message ?? "").slice(0, 300) };
    try {
      appendPluginRecord(agent.session, RECORD, data);
    } catch (error) {
      process.stderr.write(`littlewhale-stream-timeouts: could not record a stall: ${error?.message ?? error}\n`);
    }
    if (decision.kind === "give-up") return undefined;
    stalls.set(id, retries + 1);
    return { kind: "retry" };
  }, { prepend: true });
}
