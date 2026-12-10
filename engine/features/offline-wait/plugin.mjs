// The offline-wait feature's Cordis plugin, at the root. On `agent/request-error`, registered before the retry
// listeners, a failure that says the provider could not be reached is checked with a probe of the provider's host
// through the gateway. A host that answers goes on to the retries. A host that does not puts the agent in an
// offline wait: it probes every 3 s until the host answers, then sends the request again with the retry counters
// started over, or until `offlineWait` runs out, and then the turn ends with the code OFFLINE. Each state is a
// `plugin:littlewhale/offline-wait` record and a notice.
import { importDsh } from "../../runtime/dsh.mjs";
import { expiredText, mayBeOffline, offlineText, POLL_MS, restoredText, waitMs } from "./rule.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-offline-wait";

/** The bridge, for the notices. */
export const inject = ["littlewhale"];

/** The record type of this feature's entries in a session log. */
export const RECORD = "plugin:littlewhale/offline-wait";

/** Wait, unless the signal aborts first; false when aborted. */
function sleep(ms, signal) {
  if (signal.aborted) return Promise.resolve(false);
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve(true);
    }, ms);
    function onAbort() {
      clearTimeout(timer);
      resolve(false);
    }
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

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
  const limit = waitMs(config.offlineWait);

  const record = (agent, data) => {
    try {
      appendPluginRecord(agent.session, RECORD, data);
    } catch (error) {
      process.stderr.write(`littlewhale-offline-wait: could not record ${data.state}: ${error?.message ?? error}\n`);
    }
  };

  ctx.on("agent/request-error", async (payload, next) => {
    const { agent, turn, step, provider, failure } = payload;
    const url = config.probes[provider];
    if (limit === 0 || !url || !mayBeOffline(failure)) return next();
    const signal = AbortSignal.any([payload.signal, lifetime.signal]);
    const first = await probe(url, signal);
    if (signal.aborted) return undefined;
    if (first.reachable) return next();

    const model = agent.model.current()?.model ?? provider;
    const started = Date.now();
    record(agent, { state: "offline", turn, step, provider, reason: first.reason });
    ctx.littlewhale.emit("notice", { level: "warn", feature: "offline-wait", text: offlineText(model) });
    for (;;) {
      const left = limit === null ? POLL_MS : limit - (Date.now() - started);
      if (left <= 0) {
        record(agent, { state: "expired", turn, step, provider, waitedMs: Date.now() - started });
        ctx.littlewhale.emit("notice", { level: "error", feature: "offline-wait", text: expiredText(config.offlineWait) });
        throw LlmError.fromFailure({ message: expiredText(config.offlineWait), code: "OFFLINE" });
      }
      if (!(await sleep(Math.min(POLL_MS, left), signal))) return undefined;
      const result = await probe(url, signal);
      if (signal.aborted) return undefined;
      if (result.reachable) {
        record(agent, { state: "restored", turn, step, provider, waitedMs: Date.now() - started });
        ctx.littlewhale.emit("notice", { level: "info", feature: "offline-wait", text: restoredText(model) });
        return { kind: "retry" };
      }
    }
  }, { prepend: true });
}
