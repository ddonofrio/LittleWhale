// The verbatim-tail feature's Cordis plugin, at the root. It provides `littlewhaleTail`, which the summary-compaction
// feature asks where an agent's verbatim tail starts (rules.mjs `tailStart`), with the agent's own options.
import { agentOptions } from "../token-budget/agents.mjs";
import { turnStartOf } from "../compaction-strategy/surface.mjs";
import { retainTarget, tailStart } from "./rules.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-verbatim-tail";

/** The preset registry. */
export const inject = ["agentPresets"];

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {{ table: { options: object, agents: Record<string, object> } }} config
 */
export function apply(ctx, config) {
  const optionsOf = agentOptions(ctx, config.table);
  ctx.provide("littlewhaleTail", {
    optionsOf,
    /**
     * Where an agent's tail starts among its items.
     * @param {object} agent
     * @param {{ items: object[], from: number, limits: { budget: number }, tailZero?: boolean }} input
     * @returns {{ start: number, target: number }}
     */
    start(agent, { items, from, limits, tailZero = false }) {
      const options = optionsOf(agent);
      const thresholdPercent = ctx.get("littlewhaleCompactionTriggers")?.optionsOf(agent)?.thresholdPercent ?? null;
      const target = retainTarget(limits, options, thresholdPercent);
      return { start: tailStart({ items, from, target, tailTurns: options.tailTurns, cut: options.tailCut, tailZero, startsTurn: turnStartOf(agent) }), target };
    },
  });
}
