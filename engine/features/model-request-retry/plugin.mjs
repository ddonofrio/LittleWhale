// The model-request-retry feature's Cordis plugin, at the root. On `agent/request-error` it applies the retry rule
// (rule.mjs): it waits and retries, passes a context overflow on to the compaction features, or gives up. Giving up
// hands the request to the agent's next model, when the definition lists one: the agent selects it for its later
// steps, and the retry of the current step is sent to it through `llm/stream`, since DeepSeek Harness fixes a
// step's model before the step starts. Every retry and every takeover is a `plugin:littlewhale/model-request-retry`
// record in the session log before its wait. Counters are per session, per model, per step.
//
// A request a part of the engine makes on the side (runtime/side-request.mjs) is retried by the same rule and options,
// with counters of its own and `who` made it in its records. No other model takes it over: giving up leaves the failure
// to whoever asked.
import { importDsh } from "../../runtime/dsh.mjs";
import { SIDE_END, SIDE_ERROR } from "../../runtime/side-request.mjs";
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
  /** The retries of each side request, by its id. */
  const sides = new Map();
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
    else if (event?.type === OFFLINE_RECORD && event.data?.state === "restored") (event.data.request ? sides.get(event.data.request) : sessions.get(id)?.counts)?.clear();
  });
  ctx.on("session/disposed", (session) => sessions.delete(String(session?.id)));

  ctx.on("agent/assistant-stream", ({ agent, frame }) => {
    const state = stateOf(String(agent.id));
    if (frame.type === "start") state.wrote = false;
    else if (frame.type === "chunk" && writesOutput(frame.chunk)) state.wrote = true;
  });

  // The request of a step whose model gave up goes to the model that took over; everything else passes untouched.
  // A side request is not the step's: it keeps the model it names.
  ctx.on("llm/stream", (options, next) => {
    if (options?.purpose !== undefined) return next();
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

  const record = (session, data) => {
    try {
      appendPluginRecord(session, RECORD, data);
    } catch (error) {
      process.stderr.write(`littlewhale-model-request-retry: could not record ${data.kind}: ${error?.message ?? error}\n`);
    }
  };

  /**
   * Apply the rule to a failed request: count and wait before a retry, or say what else it decided.
   * @param {{ session: object, place: object, counts: Map<string, number>, provider: string, model: string, failure: object, wroteOutput: boolean, signal: AbortSignal }} request
   *   `place`: what its records say of where it was made
   * @returns {Promise<{ kind: "retry" | "pass" | "stopped" } | { kind: "give-up", reason: string }>}
   */
  async function retryOrNot({ session, place, counts, provider, model, failure, wroteOutput, signal }) {
    const kind = failureKind(failure);
    const key = `${provider}\n${model}\n${kind === "bad-request" ? "400" : "*"}`;
    const retries = counts.get(key) ?? 0;
    const decision = decide({ failure, retries, wroteOutput, options: config.options });
    if (decision.kind === "pass") return decision;
    if (signal.aborted || lifetime.signal.aborted) return { kind: "stopped" };
    if (decision.kind === "give-up") return decision;
    counts.set(key, retries + 1);
    const limit = kind === "bad-request" ? 2 : config.options.modelRetries;
    record(session, { kind: "retry", ...place, provider, model, retry: retries + 1, maxRetries: limit, delayMs: decision.delayMs, failure: shown(failure) });
    return { kind: (await sleep(decision.delayMs, AbortSignal.any([signal, lifetime.signal]))) ? "retry" : "stopped" };
  }

  ctx.on(SIDE_END, ({ asker }) => sides.delete(asker.id));
  ctx.on(SIDE_ERROR, async ({ asker, provider, model, failure, wroteOutput, signal }, next) => {
    if (!sides.has(asker.id)) sides.set(asker.id, new Map());
    const place = { who: asker.who, request: asker.id };
    const decision = await retryOrNot({ session: asker.session, place, counts: sides.get(asker.id), provider, model, failure, wroteOutput, signal });
    if (decision.kind === "pass") return next();
    if (decision.kind === "give-up") record(asker.session, { kind: "give-up", ...place, provider, model, reason: decision.reason, failure: shown(failure) });
    return decision.kind === "retry" ? { kind: "retry" } : undefined;
  });

  ctx.on("agent/request-error", async (payload, next) => {
    const { agent, turn, step, provider, failure, signal } = payload;
    const id = String(agent.id);
    const state = stateOf(id);
    const current = state.requested ?? { provider, model: agent.model.current()?.model ?? "" };
    const decision = await retryOrNot({ session: agent.session, place: { turn, step }, counts: state.counts, ...current, failure, wroteOutput: state.wrote, signal });
    if (decision.kind === "pass") return next();
    if (decision.kind === "stopped") return undefined;
    if (decision.kind === "retry") return { kind: "retry" };

    const found = modelEntry(config.models, presetOf(ctx, agent), current.provider, current.model);
    const after = found ? nextModel(found.models, found.index) : null;
    if (!after) {
      record(agent.session, { kind: "give-up", turn, step, provider: current.provider, model: current.model, reason: decision.reason, failure: shown(failure) });
      return undefined;
    }
    const effort = after.effort === "none" ? "off" : (after.effort ?? undefined);
    record(agent.session, { kind: "takeover", turn, step, from: current, to: { provider: after.provider, model: after.model }, reason: decision.reason, failure: shown(failure) });
    ctx.littlewhale.emit("notice", { level: "warn", feature: "model-request-retry", text: failoverText(current, after, decision.reason) });
    agent.model.select({ provider: after.provider, model: after.model, ...(effort ? { reasoningEffort: effort } : {}) });
    state.takeover = { provider: after.provider, model: after.model, effort };
    return { kind: "retry" };
  });
}
