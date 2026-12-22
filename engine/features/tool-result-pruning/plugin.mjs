// The tool-result-pruning feature's Cordis plugin, at the root. It provides `littlewhaleToolResultPruner`, which the
// compaction-triggers feature calls: `beforeCompaction` once a trigger fired (pruneWhen `underPressure`),
// `afterCompaction` after each compaction (`afterCompaction`, `everyTurn`), and `prune` for a request over the size
// limit. With `everyTurn` it also prunes when an agent's turn ends (`agent/turn-stopping`). Each result it shrinks
// is rewritten in place through compaction-strategy's transaction: a `compaction/prune` pricing the old node, then a
// `tool/result` replacing it with the same call and new content, so the call stays paired, the meter follows, and the
// original stays in the session log. Each prune is recorded as `plugin:littlewhale/tool-result-pruning`. It has no
// trigger of its own besides the turn's end.
import { importDsh } from "../../runtime/dsh.mjs";
import { agentOptions } from "../token-budget/agents.mjs";
import { turnStartOf } from "../compaction-strategy/surface.mjs";
import { rewriteNodes } from "../compaction-strategy/transaction.mjs";
import { planClearOld, planHeadTail, prunesAt } from "./rules.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-tool-result-pruning";

/** The token budget (the surface, priced), the preset registry (an agent's options). */
export const inject = ["littlewhaleTokenBudget", "agentPresets"];

/** The record type of this feature's entries in a session log. */
export const RECORD = "plugin:littlewhale/tool-result-pruning";

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {{ table: { options: object, agents: Record<string, object> } }} config
 */
export async function apply(ctx, config) {
  const [{ createUserMessage }, { appendPluginRecord }] = await Promise.all([importDsh("llm/llm/lib/index.js"), importDsh("core/session/lib/index.js")]);
  const budget = ctx.littlewhaleTokenBudget;
  const optionsOf = agentOptions(ctx, config.table);
  /** Agents pruning now, by agent id. */
  const running = new Set();

  const record = (session, data) => {
    try {
      appendPluginRecord(session, RECORD, data);
    } catch (error) {
      process.stderr.write(`littlewhale-tool-result-pruning: could not record a prune: ${error?.message ?? error}\n`);
    }
  };

  /** An agent's surface as items, each priced under its estimator. */
  function itemsOf(agent) {
    const measurement = budget.measure(agent);
    if (!measurement.readable) return null;
    const priced = new Map(measurement.nodes.map((node) => [node.seq, node.tokens]));
    return measurement.surface.map((node) => ({ seq: node.seq, event: node.event, message: node.message, tokens: priced.get(node.seq) ?? 0 }));
  }

  /**
   * Prune an agent's old tool results now, with its mode, when its `pruneWhen` prunes at this moment.
   * @param {object} agent
   * @param {{ reason: string, moment: "beforeCompaction" | "afterCompaction" | "turnEnd" | "payload" }} input
   * @returns {{ changed: boolean, results?: number, freed?: number }}
   */
  function prune(agent, { reason, moment }) {
    const options = optionsOf(agent);
    if (!prunesAt(options, moment)) return { changed: false };
    const id = String(agent.id);
    if (running.has(id)) return { changed: false };
    running.add(id);
    try {
      const items = itemsOf(agent);
      if (!items) return { changed: false };
      const before = items.reduce((total, item) => total + item.tokens, 0);
      let rewrites;
      let detail;
      if (options.pruneToolResults === "headTail") {
        const limits = { threshold: options.pruneThresholdChars, head: options.pruneHeadChars, tail: options.pruneTailChars };
        rewrites = planHeadTail(items, limits);
        detail = limits;
      } else {
        const plan = planClearOld(items, { protectTokens: options.pruneProtectTokens, minFreed: options.pruneMinFreedTokens, startsTurn: turnStartOf(agent) });
        rewrites = plan.rewrites;
        detail = { protectTokens: options.pruneProtectTokens, minFreed: options.pruneMinFreedTokens, prunable: plan.total };
      }
      if (!rewrites.length) return { changed: false };
      rewriteNodes({ createUserMessage }, agent.session, rewrites);
      const after = budget.measure(agent).measured;
      const freed = Math.max(0, before - after);
      record(agent.session, { kind: "pruned", reason, mode: options.pruneToolResults, when: options.pruneWhen, results: rewrites.length, seqs: rewrites.map((rewrite) => rewrite.item.seq), freed, ...detail });
      return { changed: true, results: rewrites.length, freed };
    } finally {
      running.delete(id);
    }
  }

  // pruneWhen everyTurn: a prune when the turn ends, whether or not a trigger fired.
  ctx.on("agent/turn-stopping", ({ agent }) => {
    if (optionsOf(agent).pruneWhen === "everyTurn") prune(agent, { reason: "turn-end", moment: "turnEnd" });
  });

  ctx.provide("littlewhaleToolResultPruner", {
    /** The tool-result-pruning options of an agent. */
    optionsOf,
    /** Called by compaction-triggers once a trigger fired, before any turn is summarized or dropped. */
    beforeCompaction: (agent, input) => prune(agent, { reason: input?.reason ?? "pressure", moment: "beforeCompaction" }),
    /** Called by compaction-triggers after each compaction that changed the context. */
    afterCompaction: (agent, input) => prune(agent, { reason: input?.reason ?? "pressure", moment: "afterCompaction" }),
    /** Called by compaction-triggers for a request over its size limit, whatever `pruneWhen` says. */
    prune: (agent, input) => prune(agent, { reason: input?.reason ?? "payload", moment: "payload" }),
  });
}
