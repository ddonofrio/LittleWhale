// Who answers when a call of an agent needs an approval, from the harness's options: which of its rules can ask at all
// (`asksByMode`, worked out when the node compiles, for each permission mode a client may set), and who is asked then
// (`approverOf`, the one place that chooses what the agent is told). Plain functions; texts.mjs words the answer.
import { baseTable, MODES } from "../permission-modes/rule.mjs";
import { CLASSIFY_IF_UNISOLATED, permissionOf, wildcardMatch } from "../permission-rules/rule.mjs";
import { browserOptions } from "../browser-agent-policy/rules.mjs";

/** Whether calls of an agent can ask: never, only while its commands run without OS isolation, or yes. */
export const ASKS = ["no", "unisolated", "yes"];

/** The more likely to ask of several answers. */
const most = (answers) => ASKS[Math.max(0, ...answers.map((answer) => ASKS.indexOf(answer)))];

/**
 * Whether a rule table can ask about a permission: a rule that asks, or lets the classifier decide, before one that
 * decides every call; or no rule for every call, since a call no rule matches asks.
 * @param {{ permission: string, pattern: string, action: string }[]} rules  in order; the last match decides
 * @param {string} permission
 * @returns {"no" | "unisolated" | "yes"}
 */
export function tableAsks(rules, permission) {
  const answers = [];
  for (const rule of rules.toReversed()) {
    if (!wildcardMatch(permission, rule.permission)) continue;
    answers.push(rule.action === CLASSIFY_IF_UNISOLATED ? "unisolated" : ["ask", "classify"].includes(rule.action) ? "yes" : "no");
    if (rule.pattern === "*") return most(answers);
  }
  return "yes";
}

/**
 * Whether calls of an agent can ask, whatever its permission mode, by the features that ask about a call themselves.
 * A feature the harness does not have has no options here, and asks nothing.
 * @param {(featureId: string) => Record<string, any> | null} own  the agent's options of a feature
 * @param {{ tools: Record<string, { paths?: unknown[], commands?: string[], readOnly?: boolean }>, servers: string[], browser: { rules: object[], history: string } }} agent
 * @returns {"no" | "unisolated" | "yes"}
 */
function featuresAsk(own, { tools, servers, browser }) {
  const declarations = Object.values(tools);
  const names = Object.keys(tools);
  const paths = declarations.some((tool) => tool.paths?.length);
  const shell = declarations.some((tool) => tool.commands?.length);
  const changes = names.some((name) => permissionOf(name) === "edit");
  const blocklist = own("shell-command-policy");
  const repeats = own("repeated-calls");
  const hooks = own("lifecycle-hooks");
  const everySite = browser.rules.some((rule) => rule.site === "*");
  const asks = [
    paths && own("permission-rules")?.sensitivePaths?.length > 0,
    paths && own("environment")?.outside === "ask",
    (shell || changes) && own("os-sandbox")?.escalation === "ask",
    // A plain `rm` is the one blocked command that asks instead of being refused.
    shell && blocklist && ["when-unisolated", "always"].includes(blocklist.commandBlocklist) && blocklist.blockedCommands.includes("rm"),
    servers.length > 0 && (own("mcp")?.mcpApproval ?? "never") !== "never",
    own("browser-agent-policy") && names.some((name) => name.startsWith("browser_")) && (!everySite || browser.rules.some((rule) => Object.values(rule).includes("ask"))),
    own("browser-agent-policy") && names.includes("browser_history") && browser.history === "ask",
    names.includes("computer") && own("computer-use-policy")?.computerUse === true,
    names.length > 0 && repeats && repeats.repeatDetection !== "off" && repeats.repeatAction === "ask",
    hooks && (hooks.hooks.length > 0 || hooks.hookFiles.length > 0),
  ].some(Boolean);
  if (asks) return "yes";
  // Where the sandbox keeps a deletion inside the folder, only a call it does not confine asks about it.
  return shell && blocklist?.commandBlocklist === "uncontained" && blocklist.blockedCommands.includes("rm") ? "unisolated" : "no";
}

/**
 * Whether calls of an agent can ask for an approval, under each permission mode.
 * @param {{ definition: { options: Record<string, any>, agentOptions?: Record<string, Record<string, any>> }, agent: { id: string, tools: string[], mcpServers?: string[] }, declarations: Record<string, object> }} input
 * @returns {Record<string, "no" | "unisolated" | "yes">}
 */
export function asksByMode({ definition, agent, declarations }) {
  const own = (featureId) => (definition.options?.[featureId] ? { ...definition.options[featureId], ...definition.agentOptions?.[agent.id]?.[featureId] } : null);
  const tools = Object.fromEntries([...agent.tools.map((id) => [id, {}]), ...Object.entries(declarations)]);
  const servers = agent.mcpServers ?? [];
  const always = featuresAsk(own, { tools, servers, browser: browserOptions(definition, agent, definition.options) });
  const rules = own("permission-rules")?.permissionRules;
  if (always === "yes" || !rules) return Object.fromEntries(MODES.map((mode) => [mode, always]));
  // A server's tools have names of their own, which start with the server's.
  const permissions = [...Object.keys(tools).map(permissionOf), ...servers.map((server) => `${server}_tool`)];
  return Object.fromEntries(MODES.map((mode) => [mode, most([always, ...permissions.map((permission) => tableAsks([...baseTable(mode, declarations), ...rules], permission))])]));
}

/**
 * Who approves an agent's calls: the one function that chooses what the agent is told about approvals. An option that
 * sends an approval elsewhere adds its case here, and its words to texts.mjs's `APPROVAL_TEXTS`.
 * @param {{ asks: "no" | "unisolated" | "yes", isolated: boolean, answered: boolean, subagent: boolean, flow: { approvalsDecidedBy?: string, noAnswererBehavior?: string, subagentApprovals?: string } }} input
 *   asks: under the agent's mode now; isolated: its commands run under OS isolation; answered: the client answers approvals;
 *   flow: the approval-flow feature's options
 * @returns {"nothing-asks" | "user" | "parent" | "nobody"}  parent: the agent that launched it
 */
export function approverOf({ asks, isolated, answered, subagent, flow }) {
  if (asks === "no" || (asks === "unisolated" && isolated)) return "nothing-asks";
  // The agents decide: a subagent's call goes to the agent that launched it, and a lead's own runs at once.
  if (flow.approvalsDecidedBy === "agents") return subagent ? "parent" : "nothing-asks";
  if (subagent && flow.subagentApprovals === "reject") return "nobody";
  if (answered) return "user";
  return flow.noAnswererBehavior === "run-ungated" ? "nothing-asks" : "nobody";
}
