// The compaction-strategy feature's Cordis plugin, at the root. It provides `littlewhaleCompaction`, the one entry
// point every trigger calls: it reads an agent's surface as items (surface.mjs), picks the agent's strategy
// (rules.mjs `resolveStrategy`), and hands the work to the summary-compaction, rolling-drop, or checkpoint-reset
// feature's service, or clips the middle out itself. A checkpoint that cannot fit falls back to a rolling drop. It
// records each compaction as `plugin:littlewhale/compaction-strategy`. Around each request of an agent whose
// strategy is middle-out, it asks the gateway to merge touching user messages, clip long thoughts, and cap the reply
// once a clip ran (R6).
import { importDsh } from "../../runtime/dsh.mjs";
import { agentOptions } from "../token-budget/agents.mjs";
import { CLIP_ROUNDS, clipMiddle, clipOrder, middleDrop, middleOutReplyCap, MIDDLE_OUT_TARGET_FRACTION, resolveStrategy } from "./rules.mjs";
import { runsOf, textOf, tokensOf } from "./surface.mjs";
import { openTurn, replaceSpans, rewriteNodes, stepOpen } from "./transaction.mjs";
import { FIELD } from "./transforms.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-compaction-strategy";

/** The bridge (request fields), the token budget (measurement), the preset registry, the agents (a request's agent). */
export const inject = ["littlewhale", "littlewhaleTokenBudget", "agentPresets", "agents"];

/** The record type of this feature's entries in a session log. */
export const RECORD = "plugin:littlewhale/compaction-strategy";

/** The service each strategy is provided under, by strategy. */
const SERVICES = { summary: "littlewhaleSummary", rolling: "littlewhaleRollingDrop", checkpoint: "littlewhaleCheckpoint" };

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {{ table: { options: object, agents: Record<string, object> }, local: Record<string, boolean>, localRoutes: Record<string, boolean> }} config
 */
export async function apply(ctx, config) {
  const [dshLlm, { appendPluginRecord }] = await Promise.all([importDsh("llm/llm/lib/index.js"), importDsh("core/session/lib/index.js")]);
  const dsh = { createUserMessage: dshLlm.createUserMessage, createDeveloperMessage: dshLlm.createDeveloperMessage, createAssistantMessage: dshLlm.createAssistantMessage };
  const budget = ctx.littlewhaleTokenBudget;
  const optionsOf = agentOptions(ctx, config.table);
  /** Agents compacting now, by agent id: a second trigger waits for the first. */
  const running = new Map();
  /** Agents whose middle was clipped, by agent id: their reply cap. */
  const clipped = new Map();

  const record = (session, data) => {
    try {
      appendPluginRecord(session, RECORD, data);
    } catch (error) {
      process.stderr.write(`littlewhale-compaction-strategy: could not record a compaction: ${error?.message ?? error}\n`);
    }
  };

  /**
   * The strategy an agent compacts with now.
   * @param {object} agent
   * @returns {"summary" | "rolling" | "checkpoint" | "middleOut"}
   */
  function strategyOf(agent) {
    const route = agent.session.requestHeader()?.config?.provider;
    const preset = Object.keys(config.table.agents).find((id) => optionsOf(agent) === config.table.agents[id]);
    const local = route !== undefined && route in config.localRoutes ? config.localRoutes[route] : (config.local[preset] ?? false);
    return resolveStrategy(optionsOf(agent).compactionStrategy, local ? "http://127.0.0.1" : null);
  }

  /**
   * An agent's prompt as items, with its limits.
   * @param {object} agent
   * @param {{ entering?: object[], route?: object, signal?: AbortSignal }} [input]
   */
  async function snapshot(agent, { entering = [], route, signal } = {}) {
    const limits = await budget.limits(agent, route, signal);
    const measurement = budget.measure(agent, { entering });
    const pins = ctx.get("littlewhalePins");
    const priced = new Map(measurement.nodes.map((node) => [node.seq, node.tokens]));
    const items = measurement.surface.map((node) => ({ seq: node.seq, event: node.event, message: node.message, tokens: priced.get(node.seq) ?? 0, protected: Boolean(pins?.protects?.(agent, node.seq, { budget: limits.budget, entering })) }));
    for (const message of entering) items.push({ seq: null, event: null, message, tokens: budget.price(agent, [message]), protected: true });
    return { limits, measurement, items, readable: measurement.readable };
  }

  /**
   * Clip the middle out of an agent's surface (Unsloth Studio's truncate_middle): drop middle groups, then clip
   * long texts in two rounds.
   */
  function middleOut(agent, { items, measured, target, turn, step, open, window }) {
    const outcome = middleDrop({ items, current: measured, target });
    const session = agent.session;
    let after = outcome.after;
    const rewrites = [];
    if (after > target) {
      const kept = items.map((item, index) => ({ item, index })).filter(({ index }) => !outcome.drop.includes(index));
      const order = clipOrder(kept.map(({ item }) => item)).map((at) => kept[at]);
      const texts = new Map();
      for (const keep of CLIP_ROUNDS) {
        for (const { item, index } of order) {
          if (after <= target) break;
          if (!item.event || !["user/message", "tool/result"].includes(item.event.type)) continue;
          const content = texts.get(index) ?? item.message.content;
          if (!Array.isArray(content) || content.some((block) => block?.type !== "text")) continue;
          const text = clipMiddle(content.map((block) => block.text).join(""), keep);
          if (text === null) continue;
          const next = [{ type: "text", text }];
          const priced = budget.price(agent, [{ ...item.message, content: next }]);
          after -= (texts.has(index) ? budget.price(agent, [{ ...item.message, content }]) : item.tokens) - priced;
          texts.set(index, next);
        }
      }
      for (const [index, content] of texts) rewrites.push({ item: items[index], content });
    }
    if (!outcome.drop.length && !rewrites.length) return { changed: false, after: measured };
    const spans = runsOf(outcome.drop).map((run) => ({ items: run.map((at) => items[at]), data: { strategy: "middleOut" } }));
    replaceSpans(dsh, session, { turn, step, open, spans });
    rewriteNodes(dsh, session, rewrites);
    return { changed: true, after, dropped: outcome.drop.length, clipped: rewrites.length, middleOut: true, detail: { dropped: outcome.drop.length, clipped: rewrites.length, replyCap: middleOutReplyCap(window) } };
  }

  /**
   * Free an agent's context with its strategy.
   * @param {object} agent
   * @param {{ reason: string, turn: number | null, step: number, signal?: AbortSignal, threshold?: number, target?: number, forced?: boolean, entering?: object[], route?: object, refused?: number }} request
   *   `reason`: what triggered it (pressure, overflow, manual, model-switch, cut-thought, cut-reply, payload); `forced`: tail 0
   *   but the current user message; `target`: the tokens to aim for, when the trigger knows better than the strategy
   * @returns {Promise<{ changed: boolean, strategy: string, before: number, after: number, fallback?: string, error?: string, limits: object }>}
   */
  async function compact(agent, request) {
    const id = String(agent.id);
    while (running.has(id)) await running.get(id).catch(() => {});
    const work = run(agent, request);
    running.set(id, work);
    try {
      return await work;
    } finally {
      running.delete(id);
    }
  }

  async function run(agent, request) {
    const state = await snapshot(agent, { entering: request.entering, route: request.route, signal: request.signal });
    const { limits, items } = state;
    const measured = state.measurement.measured;
    const strategy = strategyOf(agent);
    const base = { strategy, before: measured, limits };
    if (!state.readable) return { ...base, changed: false, after: measured, error: "The session's surface could not be read." };
    const window = limits.window ?? Math.max(measured, 1);
    const threshold = request.threshold ?? limits.budget ?? window;
    // A compaction outside a turn (asked for while idle) is filed under the session's latest turn and step: DeepSeek
    // Harness reads a message of turn 0 as an error.
    const latest = request.turn ? null : budget.log.events(agent.session).findLast((event) => Number.isInteger(event.data?.turn) && event.data.turn > 0)?.data ?? null;
    const turn = request.turn ?? latest?.turn ?? 1;
    const step = request.turn ? (request.step ?? 1) : Math.max(1, latest?.step ?? 1);
    // `owner`: the turn a compaction bracket names, the open one or null; `open`: whether that turn's step is open.
    const events = budget.log.events(agent.session);
    const owner = openTurn(events);
    const open = stepOpen(events, turn, step);
    const job = { ...request, items, measured, limits, threshold, window, dsh, session: agent.session, step, turn, owner, open };
    let outcome;
    let fallback;
    try {
      if (strategy === "middleOut") {
        outcome = middleOut(agent, { ...job, target: request.target ?? Math.floor(Math.min(threshold, window * MIDDLE_OUT_TARGET_FRACTION)) });
        if (outcome.changed) clipped.set(String(agent.id), middleOutReplyCap(window));
      } else {
        const service = ctx.get(SERVICES[strategy]);
        if (!service) return { ...base, changed: false, after: measured, error: `The ${strategy} strategy is not mounted.` };
        outcome = await service.run(agent, job);
        if (outcome.cannotFit && strategy === "checkpoint") {
          const rolling = ctx.get(SERVICES.rolling);
          if (rolling) {
            fallback = "rolling";
            outcome = await rolling.run(agent, job);
          }
        }
      }
    } catch (error) {
      const result = { ...base, changed: false, after: measured, error: String(error?.message ?? error), ...(fallback ? { fallback } : {}) };
      record(agent.session, { reason: request.reason, turn: request.turn ?? null, step: request.step ?? 0, strategy, before: measured, after: measured, changed: false, error: result.error, ...(fallback ? { fallback } : {}) });
      return result;
    }
    const after = outcome.changed ? (outcome.after ?? budget.measure(agent, { entering: request.entering ?? [] }).measured) : measured;
    const result = { ...base, ...outcome, after, ...(fallback ? { fallback } : {}) };
    // A compaction that changed nothing is recorded when the strategy says why (nothing to drop, say).
    if (outcome.changed || outcome.error || outcome.detail) {
      record(agent.session, { reason: request.reason, turn: request.turn ?? null, step: request.step ?? 0, strategy, before: measured, after, changed: Boolean(outcome.changed), ...(fallback ? { fallback } : {}), ...(outcome.error ? { error: outcome.error } : {}), ...(outcome.detail ? { detail: outcome.detail } : {}) });
    }
    return result;
  }

  // The request-time half of middle-out, applied by the gateway (transforms.mjs): touching user messages merged,
  // long thoughts clipped, the reply capped once a clip ran.
  ctx.on("llm/stream", (options, next) => {
    if (options?.purpose !== undefined || options?.sessionId === undefined) return next();
    const agent = ctx.agents.get(options.sessionId);
    if (agent && strategyOf(agent) === "middleOut") ctx.littlewhale.request(String(options.sessionId), { [FIELD]: { cap: clipped.get(String(agent.id)) ?? null } });
    return next();
  });

  ctx.provide("littlewhaleCompaction", {
    compact,
    strategyOf,
    snapshot,
    /** Whether an agent is compacting now. */
    busy: (agent) => running.has(String(agent.id)),
    /** The text of a message, for strategies that read it. */
    textOf,
    tokensOf,
  });
}
