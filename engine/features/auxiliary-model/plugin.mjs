// The auxiliary-model feature's Cordis plugin, at the root. It provides the `littlewhaleAuxiliary` service, which
// tells the features that make auxiliary requests (titles, summaries) which model to send them to: the harness's
// auxiliary model when it has one, else the calling agent's current model.

/** Cordis plugin name. */
export const name = "littlewhale-auxiliary-model";

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {{ route: { provider: string, model: string } | null }} config
 */
export function apply(ctx, config) {
  ctx.provide("littlewhaleAuxiliary", {
    /**
     * The model an auxiliary request of `agent` goes to, or null when neither the harness nor the agent names one.
     * @param {{ model: { current(): { provider: string, model: string } | undefined } }} [agent]
     * @returns {{ provider: string, model: string, source: "harness" | "agent" } | null}
     */
    route(agent) {
      if (config.route) return { ...config.route, source: "harness" };
      const current = agent?.model?.current();
      return current ? { provider: current.provider, model: current.model, source: "agent" } : null;
    },
  });
}
