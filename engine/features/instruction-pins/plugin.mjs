// The instruction-pins feature's Cordis plugin, at the root. It provides `littlewhalePins`, which the compaction
// features read: `protects(agent, seq, { budget, entering })` says whether a surface node is one of the agent's pinned
// instructions, which no drop removes and middle-out never clips (compaction-strategy marks it protected), and
// `kept(agent, span)` gives the text a summary of that span ends with, the pinned instructions inside it word for
// word. An agent whose strategy is checkpoint has no pins: a checkpoint carries the user's instructions forward in
// its own block. Pins are worked out from the surface each time they are asked for, so they need no record.
import { isTurnStart } from "../compaction-strategy/surface.mjs";
import { agentOptions } from "../token-budget/agents.mjs";
import { keptText, pinCeiling, pinnedSeqs } from "./rules.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-instruction-pins";

/** The token budget (the surface and its prices), the preset registry (an agent's options). */
export const inject = ["littlewhaleTokenBudget", "agentPresets"];

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {{ table: { options: object, agents: Record<string, object> } }} config
 */
export function apply(ctx, config) {
  const budget = ctx.littlewhaleTokenBudget;
  const optionsOf = agentOptions(ctx, config.table);
  /** Per agent id: the pins worked out for one surface and budget. */
  const cache = new Map();

  /**
   * The seqs of an agent's pinned instructions now.
   * @param {object} agent
   * @param {{ budget?: number | null, entering?: object[] }} [context]  the prompt budget, and the messages about to
   *   enter the surface (a new turn's message among them leaves every turn on the surface pinnable)
   * @returns {Set<number>}
   */
  function pinned(agent, context) {
    const count = optionsOf(agent).pinnedInstructions;
    if (!count || ctx.get("littlewhaleCompaction")?.strategyOf?.(agent) === "checkpoint") return new Set();
    const nodes = budget.log.nodes(agent.session);
    if (!nodes?.length) return new Set();
    const ceiling = pinCeiling(context?.budget ?? null);
    const newestEntering = (context?.entering ?? []).some((message) => isTurnStart(message));
    const key = `${nodes.length}\n${nodes.at(-1).seq}\n${count}\n${ceiling}\n${newestEntering}`;
    const cached = cache.get(String(agent.id));
    if (cached?.key === key) return cached.seqs;
    const seqs = pinnedSeqs(nodes, { count, ceiling, newestEntering, price: (messages) => budget.price(agent, messages) });
    cache.set(String(agent.id), { key, seqs });
    return seqs;
  }

  ctx.on("agent/disposed", ({ agent }) => cache.delete(String(agent.id)));

  ctx.provide("littlewhalePins", {
    /** The instruction-pins options of an agent. */
    optionsOf,
    pinned,
    /** Whether a surface node of an agent is a pinned instruction. */
    protects: (agent, seq, context) => pinned(agent, context).has(seq),
    /** What a summary of `span` (items marked `protected`) ends with: its pinned instructions, word for word. */
    kept: (agent, span) => (optionsOf(agent).pinnedInstructions ? keptText(span) : ""),
  });
}
