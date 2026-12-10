// The model-request-retry feature's Cordis plugin, at the root. On `agent/request-error` it applies the retry rule
// (rule.mjs): it waits and retries, passes a context overflow on to the compaction features, or gives up. Giving up
// hands the request to the agent's next model, when the definition lists one: the agent selects it for its later
// steps, and the retry of the current step is sent to it through `llm/stream`, since DeepSeek Harness fixes a
// step's model before the step starts. Every retry and every takeover is a `plugin:littlewhale/model-request-retry`
// record in the session log before its wait. Counters are per session, per model, per step.
import { importDsh } from "../../runtime/dsh.mjs";
import { modelEntry, presetOf } from "../provider-connections/agent-models.mjs";
import { decide, failoverText, failureKind, nextModel, writesOutput } from "./rule.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-model-request-retry";

/** The bridge (notices), the model runtime (a takeover's request), and the preset registry (which agent this is). */
export const inject = ["littlewhale", "llm", "agentPresets"];

/** The record type of this feature's entries in a session log. */
export const RECORD = "plugin:littlewhale/model-request-retry";

/** The record the offline-wait feature writes when a provider answers again; it starts the counters over. */
export const OFFLINE_RECORD = "plugin:littlewhale/offline-wait";

/**
 * Wait, unless the signal aborts first.
 * @param {number} ms
 * @param {AbortSignal} signal
 * @returns {Promise<boolean>}  false when aborted
 */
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

/** A failure as a record holds it. */
const shown = (failure) => ({ code: failure.code, ...(failure.status === undefined ? {} : { status: failure.status }), message: String(failure.message ?? "").slice(0, 500) });

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {{ options: import("./rule.mjs").RetryOptions, models: Record<string, import("../provider-connections/agent-models.mjs").ModelEntry[]> }} config
 */
export async function apply(ctx, config) {
  const { appendPluginRecord } = await importDsh("core/session/lib/index.js");
  const lifetime = new AbortController();
  ctx.effect(() => () => lifetime.abort(), "littlewhale-model-request-retry.lifetime");

  /** Per session: retries by model and kind, whether the answer in flight wrote output, the model it went to, a takeover. */
  const sessions = new Map();
  const stateOf = (id) => {
    let state = sessions.get(id);
    if (!state) sessions.set(id, (state = { counts: new Map(), wrote: false, requested: null, takeover: null }));
    return state;
  };
  const startOver = (id) => {
    const state = sessions.get(id);
    if (!state) return;
    state.counts.clear();
    state.takeover = null;
  };

  ctx.on("session/event", (session, event) => {
    const id = String(session.id);
    if (event?.type === "step/start" || event?.type === "turn/end") startOver(id);
    else if (event?.type === OFFLINE_RECORD && event.data?.state === "restored") sessions.get(id)?.counts.clear();
  });
  ctx.on("session/disposed", (session) => sessions.delete(String(session?.id)));

  ctx.on("agent/assistant-stream", ({ agent, frame }) => {
    const state = stateOf(String(agent.id));
    if (frame.type === "start") state.wrote = false;
    else if (frame.type === "chunk" && writesOutput(frame.chunk)) state.wrote = true;
  });

  // The request of a step whose model gave up goes to the model that took over; everything else passes untouched.
  ctx.on("llm/stream", (options, next) => {
    const id = options?.sessionId === undefined ? null : String(options.sessionId);
    const state = id ? sessions.get(id) : undefined;
    const takeover = state?.takeover;
    if (takeover && (options.provider !== takeover.provider || options.model !== takeover.model)) {
      state.requested = { provider: takeover.provider, model: takeover.model };
      const { reasoningEffort: _effort, ...rest } = options;
      return ctx.llm.stream({ ...rest, provider: takeover.provider, model: takeover.model, ...(takeover.effort ? { reasoningEffort: takeover.effort } : {}) });
    }
    if (id) stateOf(id).requested = { provider: options.provider, model: options.model };
    return next();
  });

  const record = (agent, data) => {
    try {
      appendPluginRecord(agent.session, RECORD, data);
    } catch (error) {
      process.stderr.write(`littlewhale-model-request-retry: could not record ${data.kind}: ${error?.message ?? error}\n`);
    }
  };

  ctx.on("agent/request-error", async (payload, next) => {
    const { agent, turn, step, provider, failure, signal } = payload;
    const id = String(agent.id);
    const state = stateOf(id);
    const current = state.requested ?? { provider, model: agent.model.current()?.model ?? "" };
    const kind = failureKind(failure);
    const key = `${current.provider}\n${current.model}\n${kind === "bad-request" ? "400" : "*"}`;
    const retries = state.counts.get(key) ?? 0;
    const decision = decide({ failure, retries, wroteOutput: state.wrote, options: config.options });
    if (decision.kind === "pass") return next();
    if (signal.aborted || lifetime.signal.aborted) return undefined;

    if (decision.kind === "retry") {
      state.counts.set(key, retries + 1);
      const limit = kind === "bad-request" ? 2 : config.options.modelRetries;
      record(agent, { kind: "retry", turn, step, provider: current.provider, model: current.model, retry: retries + 1, maxRetries: limit, delayMs: decision.delayMs, failure: shown(failure) });
      if (!(await sleep(decision.delayMs, AbortSignal.any([signal, lifetime.signal])))) return undefined;
      return { kind: "retry" };
    }

    const found = modelEntry(config.models, presetOf(ctx, agent), current.provider, current.model);
    const after = found ? nextModel(found.models, found.index) : null;
    if (!after) {
      record(agent, { kind: "give-up", turn, step, provider: current.provider, model: current.model, reason: decision.reason, failure: shown(failure) });
      return undefined;
    }
    const effort = after.effort === "none" ? "off" : (after.effort ?? undefined);
    record(agent, { kind: "takeover", turn, step, from: current, to: { provider: after.provider, model: after.model }, reason: decision.reason, failure: shown(failure) });
    ctx.littlewhale.emit("notice", { level: "warn", feature: "model-request-retry", text: failoverText(current, after, decision.reason) });
    agent.model.select({ provider: after.provider, model: after.model, ...(effort ? { reasoningEffort: effort } : {}) });
    state.takeover = { provider: after.provider, model: after.model, effort };
    return { kind: "retry" };
  });
}
