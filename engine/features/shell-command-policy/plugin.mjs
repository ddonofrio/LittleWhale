// The shell-command-policy feature's Cordis plugin, at the root of a node. It provides `littlewhaleShellCommands`
// (`parse`, `parts`), the commands a shell command line runs (parse.mjs), which the permission rules match one by one
// and the risk classifier judges. Before a shell call (`tools/pre-execute`) it applies the agent's blocklist
// (rule.mjs), knowing from the os-sandbox feature's `littlewhaleSandbox` whether the call runs under OS isolation
// (without it, no call does), and screens the Python each `python -c` runs (screen.mjs). It keeps no state.
import { presetOf } from "../provider-connections/agent-models.mjs";
import { commandsOfCall } from "../../definition/arguments.mjs";
import { commandParts, parseShell } from "./parse.mjs";
import { decideBlocklist } from "./rule.mjs";
import { inlinePython, SCREEN_FAILED, screenCode, unsafeCodeText } from "./screen.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-shell-command-policy";

/** The tool pipeline, and the presets, to know whose call it is. */
export const inject = ["tools", "agentPresets"];

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {{ agents: Record<string, { commandBlocklist: string, codeSafetyScreen: boolean }>, blockedCommands: string[], fallback: string, tools: Record<string, { commands: string[] }> }} config
 */
export function apply(ctx, config) {
  const entryOf = (preset) => config.agents[preset] ?? config.agents[config.fallback];
  const shellTools = new Set(Object.entries(config.tools ?? {}).filter(([, declaration]) => declaration.commands?.length).map(([id]) => id));

  ctx.provide("littlewhaleShellCommands", {
    /** The simple commands a command line runs. */
    parse: (text) => parseShell(text).commands,
    /** The texts of the commands a command line runs, each once. */
    parts: (text) => commandParts(text),
  });

  ctx.on("tools/pre-execute", async (exec, next) => {
    if (!shellTools.has(exec.name) || !exec.agent) return next();
    const entry = entryOf(presetOf(ctx, exec.agent));
    const commands = commandsOfCall(config.tools[exec.name], exec.arguments ?? {});
    const isolated = ctx.get("littlewhaleSandbox")?.isolated?.(exec) ?? false;
    const decision = decideBlocklist({ commands, mode: entry.commandBlocklist, blocked: config.blockedCommands, isolated });
    if (decision.kind === "deny") return { kind: "deny", reason: decision.reason };
    if (entry.codeSafetyScreen) {
      for (const code of commands.flatMap(inlinePython)) {
        const found = await screenCode(code, config.blockedCommands);
        if (found.failed) return { kind: "deny", reason: SCREEN_FAILED };
        if (found.reasons?.length) return { kind: "deny", reason: unsafeCodeText(found.reasons) };
      }
    }
    if (decision.kind === "ask") {
      const inner = await next();
      if (inner.kind !== "allow") return inner;
      return { kind: "ask", reason: decision.reason, displayReason: { en: decision.reason } };
    }
    return next();
  });
}
