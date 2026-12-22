// The compaction-triggers feature's Cordis plugin, at the root. It decides when an agent's context is compacted and
// asks the compaction-strategy feature's service to do it:
// - before every request (`agent/pre-step`, prepended, before the rest of the chain), when the measurement is over the
//   threshold, or the serialized request over `maxRequestBytes`, or the last reply was a thought the window cut;
// - on a provider's context-overflow error before any output (`agent/request-error`), compacting with no tail but
//   the current user message and re-sending the step, at most `overflowRetries` times a turn, or, with no limit,
//   while each compaction leaves the prompt smaller than the one before;
// - for output-cut-recovery, after a reply the window cut (`compactForReply`), before the step is asked for again;
// - on a model switch (`agent/request`), against the new model's window;
// - on the `compact` command, once, even below the threshold, while the agent is idle.
// How many compactions a turn may run and what happens when the prompt still cannot fit are the
// compaction-limits-and-refusals feature's (`littlewhaleCompactionLimits`); without it, one compaction runs per check
// and a prompt that still does not fit is sent with a warning.
import { importDsh } from "../../runtime/dsh.mjs";
import { agentOptions } from "../token-budget/agents.mjs";
import { usageTokens } from "../token-budget/estimate.mjs";
import { cutThoughtNote, isOverflow, MODEL_SWITCH_ERROR_CODE, OVERFLOW_ERROR_CODE, refitTarget, requestBytes, thresholdOf } from "./rules.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-compaction-triggers";

/** The bridge (commands, notices), the token budget, the preset registry, the agents. */
export const inject = ["littlewhale", "littlewhaleTokenBudget", "agentPresets", "agents"];

/** The record type of this feature's entries in a session log. */
export const RECORD = "plugin:littlewhale/compaction-triggers";

/**
 * The services of the features that free context without a model call, in the order they run: receipts for large
 * arguments of calls that already ran (tool-argument-elision), old tool results shrunk (tool-result-pruning), and
 * images offloaded (media-in-context). Each may offer `beforeCompaction(agent, input)` and `afterCompaction(agent,
 * input)`, answering `{ changed }`; `input` is `{ reason, turn, step, signal, entering, limits, threshold }`.
 */
export const RELIEFS = ["littlewhaleArgumentElision", "littlewhaleToolResultPruner", "littlewhaleMedia"];

/** The source of the note after a cut thought: a harness notice. */
export const NOTE_SOURCE = { kind: "littlewhale-compaction-triggers", form: "notice", summary: "Thinking stopped" };

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {{ table: { options: object, agents: Record<string, object> } }} config
 */
export async function apply(ctx, config) {
  const [{ LlmError, createUserMessage }, { appendPluginRecord }] = await Promise.all([importDsh("llm/llm/lib/index.js"), importDsh("core/session/lib/index.js")]);
  const budget = ctx.littlewhaleTokenBudget;
  const optionsOf = agentOptions(ctx, config.table);
  /** Per agent id: the turn counted, its overflow re-sends, the step last re-sent and its prompt then, whether output streamed, a forced compaction pending. */
  const states = new Map();
  const stateOf = (agent) => {
    const id = String(agent.id);
    let state = states.get(id);
    if (!state) states.set(id, (state = { turn: null, overflows: 0, resent: null, wrote: false, reasoning: false, answered: false, usage: null, cut: false, pending: null }));
    return state;
  };
  const turnOf = (agent, turn) => {
    const state = stateOf(agent);
    if (state.turn !== turn) Object.assign(state, { turn, overflows: 0, resent: null });
    return state;
  };

  const record = (session, data) => {
    try {
      appendPluginRecord(session, RECORD, data);
    } catch (error) {
      process.stderr.write(`littlewhale-compaction-triggers: could not record ${data.kind}: ${error?.message ?? error}\n`);
    }
  };
  const warn = (agent, text) => ctx.littlewhale.emit("notice", { level: "warn", feature: "compaction-triggers", text: `${budget.agentName(agent)}: ${text}` });

  /**
   * Ask each mounted relief (RELIEFS, in order) to free context without a model call, at one point of a compaction:
   * `beforeCompaction` once a trigger fired, `afterCompaction` after each compaction that changed the context.
   * @returns {Promise<boolean>}  whether one of them changed the context
   */
  async function relieveAt(point, agent, input) {
    let changed = false;
    for (const id of RELIEFS) {
      const relief = ctx.get(id);
      if (typeof relief?.[point] !== "function") continue;
      try {
        if ((await relief[point](agent, input))?.changed) changed = true;
      } catch (error) {
        process.stderr.write(`littlewhale-compaction-triggers: ${id}.${point} failed: ${error?.message ?? error}\n`);
      }
    }
    return changed;
  }
  const relieveFirst = (agent, input) => relieveAt("beforeCompaction", agent, input);
  const relieveAfter = (agent, input) => relieveAt("afterCompaction", agent, input);

  /**
   * Compact an agent until its prompt is under the threshold, as many times as the limits allow, then decide what a
   * prompt still over the budget does.
   * @returns {Promise<{ ran: number, after: number }>}
   */
  async function relieve(agent, { reason, turn, step, entering = [], signal, forced = false, target, route, limits, threshold, measured }) {
    const compaction = ctx.get("littlewhaleCompaction");
    if (!compaction) return { ran: 0, after: measured };
    const caps = ctx.get("littlewhaleCompactionLimits");
    let ran = 0;
    let after = measured;
    let last = null;
    let stuck = false;
    const initial = measured;
    // Reliefs that need no model call run first, before any turn is summarized or dropped; a prompt they bring under
    // the threshold is not compacted unless the compaction was asked for.
    const relief = { reason, turn, step, signal, entering, limits, threshold };
    if (await relieveFirst(agent, relief)) after = budget.measure(agent, { entering }).measured;
    while (forced || after > threshold) {
      if (caps ? !caps.allow(agent, turn, stuck) : ran >= 1) break;
      caps?.count(agent, turn);
      // A forced compaction with no target of its own frees all it can, as the compact command does.
      last = await compaction.compact(agent, { reason, turn, step, signal, threshold, target: target ?? (forced ? 0 : undefined), forced, tailZero: reason === "overflow", entering, route });
      ran += 1;
      if (last.error) {
        record(agent.session, { kind: "failed", reason, turn, error: last.error });
        if (reason !== "overflow" && reason !== "model-switch") warn(agent, `context compaction failed: ${last.error}`);
      }
      if (!last.changed) break;
      const previous = after;
      after = last.after;
      if (await relieveAfter(agent, relief)) after = budget.measure(agent, { entering }).measured;
      // The first compaction is measured against the provider's count, the later ones against the same estimate.
      stuck = ran > 1 && after >= previous;
      forced = false;
      target = undefined;
    }
    if (limits.budget !== null && after > limits.budget && reason !== "overflow") {
      const cannot = { reason, turn, step, initial, after, limits, attempts: ran, last, entering };
      if (caps) await caps.cannotFit(agent, cannot);
      else warn(agent, `the prompt (${after} tokens) is still over the budget (${limits.budget}); it is sent anyway.`);
    }
    return { ran, after, last };
  }

  // Before every request: pressure, request size, a thought the window cut.
  ctx.on(
    "agent/pre-step",
    async (payload, next) => {
      const { agent, messages: entering = [], turn, step, signal } = payload;
      const options = optionsOf(agent);
      const state = turnOf(agent, turn);
      const cut = state.cut;
      state.cut = false;
      if (options.autoCompact && ctx.get("littlewhaleCompaction")) {
        const limits = await budget.limits(agent, undefined, signal);
        if (limits.window !== null) {
          const measured = budget.measure(agent, { entering }).measured;
          const threshold = thresholdOf(limits, options.thresholdPercent);
          let reason = measured > threshold ? "pressure" : null;
          if (!reason && cut) reason = "cut-thought";
          if (!reason && options.maxRequestBytes !== null) {
            const bytes = requestBytes({ messages: [...agent.session.deriveMessages(), ...entering], tools: agent.session.requestHeader()?.tools ?? [] });
            if (bytes > options.maxRequestBytes) {
              const pruner = ctx.get("littlewhaleToolResultPruner");
              record(agent.session, { kind: "payload", turn, step, bytes, limit: options.maxRequestBytes });
              // A pruner that frees nothing leaves the request to a compaction.
              const pruned = pruner?.prune ? await pruner.prune(agent, { reason: "payload", turn, step, signal }) : null;
              if (!pruned?.changed) reason = "payload";
            }
          }
          if (reason) await relieve(agent, { reason, turn, step, entering, signal, forced: reason !== "pressure", limits, threshold, measured });
        }
      }
      const decision = await next();
      if (cut && options.recoverCutThought && decision?.kind === "enter") {
        const archive = ctx.get("littlewhaleArchive");
        const text = cutThoughtNote(Boolean(archive?.searchable?.(agent)), archive?.transcriptPath?.(agent) ?? null);
        return { ...decision, messages: [...decision.messages, createUserMessage({ content: [{ type: "text", text }], source: NOTE_SOURCE })] };
      }
      return decision;
    },
    { prepend: true },
  );

  // What a reply streamed: an overflow after output is not an overflow, and a thought the window cut is noted.
  ctx.on("agent/assistant-stream", ({ agent, frame }) => {
    const state = stateOf(agent);
    if (frame.type === "start") Object.assign(state, { wrote: false, reasoning: false, answered: false, usage: null });
    if (frame.type !== "chunk") return;
    const chunk = frame.chunk;
    if (chunk.type === "reasoning-delta") Object.assign(state, { wrote: true, reasoning: true });
    else if (chunk.type === "text-delta" || chunk.type === "tool-call-delta") Object.assign(state, { wrote: true, answered: true });
    else if (chunk.type === "usage") state.usage = chunk.usage;
    else if (chunk.type === "finish" && chunk.reason?.kind === "max-tokens" && state.reasoning && !state.answered && optionsOf(agent).recoverCutThought) {
      // The window, not the reply cap, cut the thought: the prompt and the thought filled it.
      const window = budget.lastWindow?.(agent) ?? null;
      const used = usageTokens(state.usage);
      if (window === null || used === null || used >= window - 16) {
        state.cut = true;
        record(agent.session, { kind: "cut-thought", used, window });
      }
    }
  });

  // A provider's context-overflow error before any output: compact with no tail and re-send the step.
  ctx.on(
    "agent/request-error",
    async (payload, next) => {
      const { agent, turn, step, failure, signal } = payload;
      const state = turnOf(agent, turn);
      const options = optionsOf(agent);
      if (!isOverflow(failure) || state.wrote || !options.autoCompact) return next();
      const stop = () => {
        throw new LlmError(failure.message, OVERFLOW_ERROR_CODE);
      };
      if ((options.overflowRetries !== null && state.overflows >= options.overflowRetries) || !ctx.get("littlewhaleCompaction")) stop();
      state.overflows += 1;
      const limits = await budget.limits(agent, undefined, signal);
      const measured = budget.measure(agent).measured;
      const threshold = limits.window === null ? measured : thresholdOf(limits, options.thresholdPercent);
      record(agent.session, { kind: "overflow", turn, step, attempt: state.overflows, message: failure.message });
      const outcome = await relieve(agent, { reason: "overflow", turn, step, signal, forced: true, target: refitTarget(failure.message, measured), limits, threshold, measured });
      if (!outcome.ran || !outcome.last?.changed) stop();
      // With no limit, a step whose prompt no longer gets smaller would be re-sent forever.
      if (options.overflowRetries === null && state.resent?.step === step && outcome.after >= state.resent.after) stop();
      state.resent = { step, after: outcome.after };
      return { kind: "retry" };
    },
    { prepend: true },
  );

  // A model switch: compact against the new model's window before the first request to it.
  ctx.on(
    "agent/request",
    async (payload, next) => {
      const config = await next();
      const { agent, turn, step, signal } = payload;
      const previous = agent.session.requestHeader()?.config;
      if (!previous || !config || (previous.provider === config.provider && previous.model === config.model) || !optionsOf(agent).autoCompact) return config;
      const route = { provider: config.provider, model: config.model };
      const limits = await budget.limits(agent, route, signal);
      if (limits.window === null) return config;
      const measured = budget.measure(agent, { header: { config: route, tools: agent.session.requestHeader()?.tools ?? [] } }).measured;
      const threshold = thresholdOf(limits, optionsOf(agent).thresholdPercent);
      if (measured <= threshold) return config;
      const outcome = await relieve(agent, { reason: "model-switch", turn, step, signal, route, limits, threshold, measured });
      if (outcome.after > limits.budget) throw new LlmError(`Could not compact the context for ${config.model}: ${outcome.after} tokens do not fit its budget of ${limits.budget}.`, MODEL_SWITCH_ERROR_CODE);
      return config;
    },
    { prepend: true },
  );

  /**
   * Compact an agent once while it is idle: now when it is, after its turn when it is not.
   * @param {object} agent
   * @returns {Promise<object>}  what the compaction did
   */
  function compactWhenIdle(agent) {
    const compaction = ctx.get("littlewhaleCompaction");
    if (!compaction) return Promise.resolve({ changed: false, error: "No compaction strategy is mounted." });
    // Asked for, a compaction frees all it can: a drop keeps only what is protected and the newest turn.
    const task = (signal) => compaction.compact(agent, { reason: "manual", turn: null, step: 0, signal, forced: true, manual: true, target: 0 });
    const attempt = () => {
      try {
        return agent.runMaintenance(task);
      } catch {
        return null;
      }
    };
    const now = attempt();
    if (now) return now;
    const state = stateOf(agent);
    state.pending ??= (async () => {
      for (;;) {
        await agent.whenIdle();
        const later = attempt();
        if (later) {
          state.pending = null;
          return later;
        }
      }
    })();
    return state.pending;
  }

  const offs = [
    ctx.littlewhale.command("compact", async ({ session } = {}) => {
      const agent = ctx.agents.get(String(session ?? ""));
      if (!agent) throw Object.assign(new Error(`No agent of this node runs the session ${session}; pass { session } with node.session or an agent's session.`), { code: "UNKNOWN_SESSION" });
      const outcome = await compactWhenIdle(agent);
      return { compacted: Boolean(outcome?.changed), strategy: outcome?.strategy ?? null, before: outcome?.before ?? null, after: outcome?.after ?? null, ...(outcome?.error ? { error: outcome.error } : {}) };
    }),
  ];
  ctx.effect(() => () => {
    for (const off of offs) off();
  }, "littlewhale-compaction-triggers.commands");
  ctx.on("agent/disposed", ({ agent }) => states.delete(String(agent.id)));

  ctx.provide("littlewhaleCompactionTriggers", {
    /** The triggers' options of an agent. */
    optionsOf,
    /** Compact an agent once, now or after its turn; what the context family's compact tool schedules. */
    compactWhenIdle,
    /**
     * Compact an agent now, inside its turn (a tool that needs room, such as read_context), aiming at `target`
     * tokens of the token budget's measure. The turn in progress is kept as every strategy keeps it.
     * @param {object} agent
     * @param {{ target: number, signal?: AbortSignal, reason?: string }} input
     * @returns {Promise<{ changed: boolean, after: number, error?: string }>}
     */
    async compactFor(agent, { target, signal, reason = "room" }) {
      const compaction = ctx.get("littlewhaleCompaction");
      if (!compaction) return { changed: false, after: budget.measure(agent).measured, error: "No compaction strategy is mounted." };
      return compaction.compact(agent, { reason, turn: null, step: 0, signal, target: Math.max(0, target), forced: true });
    },
    /**
     * Compact an agent inside its step, after a reply the window cut, so that asking again leaves the reply more
     * room: all the strategy can free, as many times as the turn's limits allow. A prompt still over the budget is
     * the compaction-limits-and-refusals feature's to send or to refuse, which ends the turn by throwing.
     * @param {object} agent
     * @param {{ turn: number, step: number, signal?: AbortSignal }} input
     * @returns {Promise<{ after: number } | null>}  the prompt's tokens now, or null when the agent's context is not
     *   compacted automatically
     */
    async compactForReply(agent, { turn, step, signal }) {
      const options = optionsOf(agent);
      if (!options.autoCompact || !ctx.get("littlewhaleCompaction")) return null;
      const limits = await budget.limits(agent, undefined, signal);
      if (limits.window === null) return null;
      const { after } = await relieve(agent, { reason: "cut-reply", turn, step, signal, forced: true, limits, threshold: thresholdOf(limits, options.thresholdPercent), measured: budget.measure(agent).measured });
      return { after };
    },
    /** Whether a compaction is already scheduled for after an agent's turn. */
    scheduled: (agent) => Boolean(states.get(String(agent.id))?.pending),
  });
}
