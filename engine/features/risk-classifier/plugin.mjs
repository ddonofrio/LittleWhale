// The risk classifier's Cordis plugin, at the root of a node. It provides the `littlewhaleRiskClassifier` service,
// which the permission-rules feature asks about each call a `classify` rule decides (rule.mjs). It keeps no state.
import { isHighRisk } from "./rule.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-risk-classifier";

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {{ tools: Record<string, object> }} config
 */
export function apply(ctx, config) {
  const tools = config.tools ?? {};
  ctx.provide("littlewhaleRiskClassifier", {
    /**
     * Whether a tool call is high-risk.
     * @param {{ name: string, arguments?: Record<string, unknown> }} exec
     * @returns {boolean}
     */
    isHighRisk(exec) {
      return isHighRisk({ tool: exec.name, args: exec.arguments ?? {}, declaration: tools[exec.name] });
    },
  });
}
