// The environment feature's Cordis plugin: it decides, before each tool call, whether the call reaches outside the
// environment's folder and what to do then (rule.mjs). A refusal is the tool's result, a sentence the model reads;
// an `ask` goes to DeepSeek Harness's approval channel, which the host turns into an interaction.
import { decide } from "./rule.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-environment";

/** The tool registry, whose pre-execute hook this plugin joins. */
export const inject = ["tools"];

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {{ folder: string, outside: string }} config
 */
export function apply(ctx, config) {
  ctx.on("tools/pre-execute", async (exec, next) => {
    const decision = decide({ tool: exec.name, args: exec.arguments ?? {}, folder: config.folder, outside: config.outside });
    if (decision.kind === "allow") return next();
    if (decision.kind === "ask") return { kind: "ask", reason: decision.reason, displayReason: { en: decision.reason } };
    return { kind: "deny", reason: decision.reason };
  });
}
