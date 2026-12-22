// The offline-wait feature's Cordis plugin, at the root. A model request that failed in a way that says the provider is
// away is waited for and sent again, whoever made it: an agent's loop (`agent/request-error`, registered before the
// retry listeners) or a part of the engine that asks on the side (runtime/side-request.mjs). waits.mjs holds the waits;
// this plugin brings it the failures, the gateway's probe of a host, and what says that a request went through (its
// answer committed as an assistant message, or a side request's end), and writes its records and notices. When a wait
// runs out the turn ends with the code OFFLINE, and a side request with that failure. An agent's wait is dropped when
// its turn ends. Each state is a `plugin:littlewhale/offline-wait` record in the session of who waits, with `who`:
// `offline` at the start, then `restored` or `expired`.
import { importDsh } from "../../runtime/dsh.mjs";
import { agentName, SIDE_END, SIDE_ERROR } from "../../runtime/side-request.mjs";
import { expiredText, sideExpiredText } from "./rule.mjs";
import { createWaits } from "./waits.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-offline-wait";

/** The bridge, for the notices. */
export const inject = ["littlewhale"];

/** The record type of this feature's entries in a session log. */
export const RECORD = "plugin:littlewhale/offline-wait";

/**
 * Whether the provider's host answers, asked of the gateway.
 * @param {string} url
 * @param {AbortSignal} signal
 * @returns {Promise<{ reachable: boolean, reason: string | null }>}
 */
async function probe(url, signal) {
  try {
    const response = await fetch(url, { signal });
    const body = await response.json();
    return { reachable: Boolean(body.reachable), reason: body.reason ?? null };
  } catch (error) {
    return { reachable: false, reason: error?.message ?? String(error) };
  }
}

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {{ offlineWait: number | null, probes: Record<string, string> }} config  `probes`: runtime route → probe URL
 */
export async function apply(ctx, config) {
  const { appendPluginRecord } = await importDsh("core/session/lib/index.js");
  const { LlmError } = await importDsh("llm/llm/lib/index.js");
  const lifetime = new AbortController();
  ctx.effect(() => () => lifetime.abort(), "littlewhale-offline-wait.lifetime");

  const notice = (level, text) => ctx.littlewhale.emit("notice", { level, feature: "offline-wait", text });
  const { onFailure, restored, drop } = createWaits({
    minutes: config.offlineWait,
    reach: (provider) => (config.probes[provider] ? (signal) => probe(config.probes[provider], signal) : null),
    lifetime: lifetime.signal,
    notice,
    record(session, data) {
      try {
        appendPluginRecord(session, RECORD, data);
      } catch (error) {
        process.stderr.write(`littlewhale-offline-wait: could not record ${data.state}: ${error?.message ?? error}\n`);
      }
    },
  });

  ctx.on("session/event", (session, event) => {
    if (event?.type === "turn/end") drop(String(session.id));
  });
  ctx.on("session/disposed", (session) => drop(String(session?.id)));

  // An agent's request went through: its answer was committed as an assistant message.
  ctx.on("agent/assistant-stream", ({ agent, frame }) => {
    if (frame.type === "end" && frame.outcome?.kind === "committed" && frame.outcome.eventType === "assistant/message") restored(String(agent.session.id));
  });
  ctx.on(SIDE_END, ({ asker, answered }) => (answered ? restored(asker.id) : drop(asker.id)));

  ctx.on("agent/request-error", async (payload, next) => {
    const { agent, turn, step, provider, failure, signal } = payload;
    const model = agent.model.current()?.model ?? provider;
    const outcome = await onFailure({ key: String(agent.session.id), session: agent.session, who: agentName(ctx, agent), place: { turn, step }, provider, model, failure, signal });
    if (outcome === "pass") return next();
    if (outcome === "expired") {
      notice("error", expiredText(config.offlineWait));
      throw LlmError.fromFailure({ message: expiredText(config.offlineWait), code: "OFFLINE" });
    }
    return outcome === "retry" ? { kind: "retry" } : undefined;
  }, { prepend: true });

  ctx.on(SIDE_ERROR, async ({ asker, provider, model, failure, signal }, next) => {
    const outcome = await onFailure({ key: asker.id, session: asker.session, who: asker.who, place: { request: asker.id }, provider, model, failure, signal });
    if (outcome === "pass") return next();
    if (outcome === "expired") {
      const message = sideExpiredText(config.offlineWait, asker.who);
      notice("error", message);
      return { kind: "fail", failure: { message, code: "OFFLINE" } };
    }
    return outcome === "retry" ? { kind: "retry" } : undefined;
  }, { prepend: true });
}
