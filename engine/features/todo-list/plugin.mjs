// The todo-list feature's Cordis plugin, at the root of a node. It folds every session's `todo/write` events into
// the `littlewhaleTodos` projection (rules.mjs `foldTodos`), which a continued session restores from its log, and
// provides the `littlewhaleTodos` service, through which the planning family's read_plans reads any agent's plan.
// When an agent is disposed, its last plan is kept, so the others can still read it.
import { foldTodos } from "./rules.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-todos";

/** The live agents and session projections. */
export const inject = ["agents", "sessionProjections"];

/** Whether a value is a plan: a list of items, each a content and a status, or null. */
function isPlan(value) {
  return value === null || (Array.isArray(value) && value.every((item) => item && typeof item.content === "string" && typeof item.status === "string"));
}

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 */
export async function apply(ctx) {
  const plans = await ctx.sessionProjections.register({
    key: "littlewhaleTodos",
    stateVersion: 1,
    stateSchema: { parse: (value) => (isPlan(value) ? value : null) },
    init: () => null,
    apply: (state, event) => foldTodos(state, event),
  });
  /** The last plan of each disposed agent, by session. */
  const kept = new Map();

  ctx.on("agent/disposed", ({ agent }) => {
    try {
      kept.set(String(agent.id), plans.stateOf(agent.session));
    } catch {
      // A session already detached has nothing more to keep.
    }
  });

  ctx.provide("littlewhaleTodos", {
    /**
     * The last plan an agent's session recorded, or null.
     * @param {string} session
     * @returns {{ content: string, status: string }[] | null}
     */
    of(session) {
      const live = ctx.agents.get(String(session));
      if (live) return plans.stateOf(live.session);
      return kept.get(String(session)) ?? null;
    },
  });
}
