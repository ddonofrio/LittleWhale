// The risk classifier's Cordis plugin, at the root of a node. It provides the `littlewhaleRiskClassifier` service,
// which the permission-rules feature asks about each call a `classify` rule decides (rule.mjs). With the
// shell-command-policy feature mounted, a shell call is also judged by each command its line runs, as that feature
// reads them (commands inside `$(…)` and `bash -c` among them). It keeps no state.
import { commandsOfCall } from "../../definition/arguments.mjs";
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
      const declaration = tools[exec.name];
      const args = exec.arguments ?? {};
      if (isHighRisk({ tool: exec.name, args, declaration })) return true;
      // Looked up when needed: the reader is the shell-command-policy feature's, when it is mounted.
      const reader = ctx.get("littlewhaleShellCommands");
      if (!reader || !declaration?.commands?.length) return false;
      const parts = commandsOfCall(declaration, args).flatMap((command) => reader.parts(command));
      return parts.some((part) => isHighRisk({ tool: exec.name, args: { ...args, [declaration.commands[0]]: part }, declaration }));
    },
  });
}
