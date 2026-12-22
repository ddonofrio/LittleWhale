// The shell-command-policy feature's Cordis plugin, at the root of a node. It provides `littlewhaleShellCommands`
// (`parse`, `parts`), the commands a shell command line runs (parse.mjs), which the permission rules match one by one
// and the risk classifier judges. Before a shell call (`tools/pre-execute`; a tool alias's call as the call of its
// target it makes) it applies the agent's blocklist (rule.mjs), knowing from the os-sandbox feature's
// `littlewhaleSandbox` whether the call runs under OS isolation (without it, no call does), and screens the Python
// each `python -c` runs (screen.mjs). It keeps no state.
import { presetOf } from "../provider-connections/agent-models.mjs";
import { callAsDeclared, commandsOfCall } from "../../definition/arguments.mjs";
import { commandParts, parseShell } from "./parse.mjs";
import { decideBlocklist } from "./rule.mjs";
import { inlinePython, SCREEN_FAILED, screenCode, unsafeCodeText } from "./screen.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-shell-command-policy";

/** The tool pipeline, and the presets, to know whose call it is. */
export const inject = ["tools", "agentPresets"];

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {{ agents: Record<string, { commandBlocklist: string, codeSafetyScreen: boolean, declarations: Record<string, object> }>, blockedCommands: string[], fallback: string, tools: Record<string, { commands: string[] }> }} config
 */
export function apply(ctx, config) {
  const entryOf = (preset) => config.agents[preset] ?? config.agents[config.fallback];

  ctx.provide("littlewhaleShellCommands", {
    /** The simple commands a command line runs. */
    parse: (text) => parseShell(text).commands,
    /** The texts of the commands a command line runs, each once. */
    parts: (text) => commandParts(text),
  });

  ctx.on("tools/pre-execute", async (exec, next) => {
    if (!exec.agent) return next();
    const preset = presetOf(ctx, exec.agent);
    // A call of a tool declared as another (an alias) is judged as the call of that tool it makes.
    const judged = callAsDeclared(config.agents[preset]?.declarations ?? config.tools, exec.name, exec.arguments ?? {});
    if (!judged.declaration?.commands?.length) return next();
    const entry = entryOf(preset);
    const commands = commandsOfCall(judged.declaration, judged.args);
    const sandbox = ctx.get("littlewhaleSandbox");
    const call = { ...exec, name: judged.name, arguments: judged.args };
    const isolated = sandbox?.isolated?.(call) ?? false;
    const signalsConfined = sandbox?.signalsConfined?.(call) ?? false;
    const decision = decideBlocklist({ commands, mode: entry.commandBlocklist, blocked: config.blockedCommands, isolated, signalsConfined });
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
