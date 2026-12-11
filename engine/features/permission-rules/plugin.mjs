// The permission-rules feature's Cordis plugin, at the root of a node. Before each tool call (`tools/pre-execute`,
// after the environment feature) it decides the call by the rule table (rule.mjs): the agent's mode's base table
// from the permission-modes feature's service, the agent's rules, and the rules of the ignore files it read when the
// node opened; the approvals the approval-flow feature saved let a call through. A `classify` decision asks the
// risk classifier's service (no classifier: ask); a refusal is Kilo Code's denial text; an ask is described to the
// approval-flow feature (what the call names, what "always" saves) and goes to DeepSeek Harness's approval channel.
// Each refusal and ask is recorded in the agent's log with the rules that decided it. It hides from each new agent
// the tools whose permission its rules deny entirely.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { presetOf } from "../provider-connections/agent-models.mjs";
import { importDsh } from "../../runtime/dsh.mjs";
import { askText, CLASSIFY_IF_UNISOLATED, decide, deniedText, hiddenTools, ignoreRules, riskText } from "./rule.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-permission-rules";

/** The tool registry, whose pre-execute hook this plugin joins, and the presets, to know whose call it is. */
export const inject = ["tools", "agentPresets"];

/** The record type of this feature's entries in a session log. */
export const RECORD = "plugin:littlewhale/permission-rules";

/**
 * The rules of the ignore files at the top of a folder; a missing file has none.
 * @param {string} folder
 * @param {string[]} names
 * @returns {object[]}
 */
export function readIgnoreRules(folder, names) {
  return names.flatMap((file) => {
    try {
      return ignoreRules(readFileSync(join(folder, file), "utf8"));
    } catch {
      return [];
    }
  });
}

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {{ folder: string, agents: Record<string, { agentId: string, rules: object[], tools: string[] }>, rules: object[], tools: Record<string, object>,
 *   sensitivePaths: string[], protectedPaths: string[], ignoreFiles: string[] }} config
 */
export async function apply(ctx, config) {
  const { appendPluginRecord } = await importDsh("core/session/lib/index.js");
  const ignore = readIgnoreRules(config.folder, config.ignoreFiles ?? []);
  const entryOf = (agent) => config.agents[presetOf(ctx, agent)] ?? { rules: config.rules, tools: [] };
  const record = (agent, data) => {
    try {
      appendPluginRecord(agent.session, RECORD, data);
    } catch (error) {
      process.stderr.write(`littlewhale-permission-rules: could not record a decision: ${error?.message ?? error}\n`);
    }
  };

  ctx.on("tools/pre-execute", async (exec, next) => {
    if (!exec.agent) return next();
    // Looked up when needed, not injected: each runs whether or not the other permission features are mounted.
    const modes = ctx.get("littlewhalePermissionModes");
    const approvals = ctx.get("littlewhaleApprovals");
    const entry = entryOf(exec.agent);
    const decision = decide({
      tool: exec.name,
      args: exec.arguments ?? {},
      declaration: config.tools[exec.name],
      folder: config.folder,
      rules: [...(modes?.tableFor(exec.agent) ?? []), ...entry.rules],
      ignore,
      saved: (permission, subject) => approvals?.allows(exec.agent, permission, [subject]) ?? false,
      sensitivePaths: config.sensitivePaths,
      protectedPaths: config.protectedPaths,
      // Looked up when needed: with the shell-command-policy feature, each command of a line is matched on its own.
      split: ctx.get("littlewhaleShellCommands")?.parts,
    });
    let action = decision.action;
    let reason = askText(exec.name, decision.patterns);
    if (action === CLASSIFY_IF_UNISOLATED) action = ctx.get("littlewhaleSandbox")?.isolated?.(exec) ? "allow" : "classify";
    if (action === "classify") {
      const classifier = ctx.get("littlewhaleRiskClassifier");
      const high = classifier ? classifier.isHighRisk(exec) : true;
      action = high ? "ask" : "allow";
      if (high) reason = riskText(exec.name, decision.patterns);
    }
    const rules = decision.rules.map(({ permission, pattern, action: ruleAction, source }) => ({ permission, pattern, action: ruleAction, ...(source ? { source } : {}) }));
    if (action === "deny") {
      record(exec.agent, { kind: "decision", call: String(exec.callId), tool: exec.name, action, rules });
      return { kind: "deny", reason: deniedText(decision.rules.map(({ permission, pattern, action: ruleAction }) => ({ permission, pattern, action: ruleAction }))) };
    }
    if (action === "allow") return next();
    // The other rules decide first: a call they refuse is refused, not asked about.
    const inner = await next();
    if (inner.kind !== "allow") return inner;
    record(exec.agent, { kind: "decision", call: String(exec.callId), tool: exec.name, action, rules, ...(decision.sensitive ? { sensitive: true } : {}) });
    approvals?.describe(exec.callId, { permission: decision.permission, patterns: decision.patterns, always: decision.always });
    return { kind: "ask", reason, displayReason: { en: reason } };
  });

  // A new agent is not offered the tools its rules deny entirely.
  ctx.on("agent/created", ({ agent }) => {
    const entry = entryOf(agent);
    for (const tool of hiddenTools(entry.tools, entry.rules)) {
      try {
        agent.ctx.tools.restrict({ deny: [tool] });
      } catch {
        // Nothing registered the tool for this agent.
      }
    }
  });
}
