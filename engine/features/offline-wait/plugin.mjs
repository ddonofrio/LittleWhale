// The offline-wait feature's Cordis plugin, at the root. On `agent/request-error`, registered before the retry
// listeners, a failure that says the provider is away (rule.mjs `awayWay`) puts the agent in an offline wait instead
// of ending the turn. A host that cannot be reached is probed through the gateway every 3 s (a host that answers the
// first probe goes on to the retries) and the request is sent again when it answers. A host that answers that it is
// not serving now cannot be probed, so the request is its own probe: it is sent again after `resendDelayMs`. While
// the answer is again "away", of either way, the same wait goes on; it ends when a request goes through (its answer
// is committed as an assistant message), or when the provider answers with another failure, which goes on to the
// retries; `offlineWait` counts from the wait's start, and when it runs out the turn ends with the code OFFLINE. The
// wait is per agent session, dropped when its turn ends. Each state is a `plugin:littlewhale/offline-wait` record and
// a notice: `offline` at the start, then `restored` or `expired`.
import { importDsh } from "../../runtime/dsh.mjs";
import { awayWay, expiredText, offlineText, POLL_MS, resendDelayMs, restoredText, waitMs } from "./rule.mjs";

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

/** A failure as a record holds it. */
const shown = (failure) => ({ code: failure.code, ...(failure.status === undefined ? {} : { status: failure.status }), message: String(failure.message ?? "").slice(0, 500) });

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

  /** Per session: the wait in progress, `{ started, resends, model, provider }`. */
  const waits = new Map();

  const record = (agent, data) => {
    try {
      appendPluginRecord(agent.session, RECORD, data);
    } catch (error) {
      process.stderr.write(`littlewhale-offline-wait: could not record ${data.state}: ${error?.message ?? error}\n`);
    }
  };

  /** The provider answers again: the wait of this session is over. */
  const restored = (agent, turn, step) => {
    const id = String(agent.session.id);
    const wait = waits.get(id);
    if (!wait) return;
    waits.delete(id);
    record(agent, { state: "restored", turn, step, provider: wait.provider, waitedMs: Date.now() - wait.started });
    ctx.littlewhale.emit("notice", { level: "info", feature: "offline-wait", text: restoredText(wait.model) });
  };

  ctx.on("session/event", (session, event) => {
    if (event?.type === "turn/end") waits.delete(String(session.id));
  });
  ctx.on("session/disposed", (session) => waits.delete(String(session?.id)));

  // A request went through: its answer was committed as an assistant message.
  ctx.on("agent/assistant-stream", ({ agent, frame }) => {
    if (frame.type === "end" && frame.outcome?.kind === "committed" && frame.outcome.eventType === "assistant/message") {
      const wait = waits.get(String(agent.session.id));
      if (wait) restored(agent, wait.turn, wait.step);
    }
  });

  ctx.on("agent/request-error", async (payload, next) => {
    const { agent, turn, step, provider, failure } = payload;
    const id = String(agent.session.id);
    const url = config.probes[provider];
    let wait = waits.get(id);
    const way = limit === 0 ? null : awayWay(failure);
    if (!way || (way === "unreachable" && !url && !wait)) {
      // The provider answered with another failure: whatever wait there was is over, and the retries take it.
      restored(agent, turn, step);
      return next();
    }
    const signal = AbortSignal.any([payload.signal, lifetime.signal]);
    // A host that answers: the request is its own probe. A host that may not: the gateway's probe says.
    let answers = way === "not-serving" || !url;
    let reason = way === "not-serving" ? shown(failure) : null;
    if (!answers) {
      const first = await probe(url, signal);
      if (signal.aborted) return undefined;
      if (first.reachable && !wait) return next();
      answers = first.reachable;
      reason = first.reason;
    }

    if (!wait) {
      const model = agent.model.current()?.model ?? provider;
      wait = { started: Date.now(), resends: 0, model, provider, turn, step };
      waits.set(id, wait);
      record(agent, { state: "offline", turn, step, provider, way, reason });
      ctx.littlewhale.emit("notice", { level: "warn", feature: "offline-wait", text: offlineText(model, way) });
    }
    Object.assign(wait, { turn, step });
    for (;;) {
      const left = limit === null ? Infinity : limit - (Date.now() - wait.started);
      if (left <= 0) {
        waits.delete(id);
        record(agent, { state: "expired", turn, step, provider, waitedMs: Date.now() - wait.started });
        ctx.littlewhale.emit("notice", { level: "error", feature: "offline-wait", text: expiredText(config.offlineWait) });
        throw LlmError.fromFailure({ message: expiredText(config.offlineWait), code: "OFFLINE" });
      }
      if (answers) {
        if (!(await sleep(Math.min(resendDelayMs(wait.resends), left), signal))) return undefined;
        wait.resends += 1;
        return { kind: "retry" };
      }
      if (!(await sleep(Math.min(POLL_MS, left), signal))) return undefined;
      const result = await probe(url, signal);
      if (signal.aborted) return undefined;
      if (result.reachable) return { kind: "retry" };
    }
  }, { prepend: true });
}
