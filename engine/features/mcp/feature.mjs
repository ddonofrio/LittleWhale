// The mcp feature: the MCP servers a definition declares (definition/mcp-servers.mjs), started for the agents that
// name them, their tools offered to those agents as `mcp__<server>__<tool>` (all at once, or behind `mcp_tool_search`
// when their schemas would fill too much of a small window), their calls asked about by name, and their results
// shaped for a small model. The rules are rules.mjs; plugin.mjs, mounted in each such agent's preset, starts the
// servers through DeepSeek Harness's MCP client and applies them. The mcp tool family offers the resource tools and
// `mcp_tool_search`.
import { agentConfig, dynamicOf, searchAddedFor, serverNotes } from "./rules.mjs";

/** The plugin's file URL, as the patch names it. */
export const PLUGIN = new URL("./plugin.mjs", import.meta.url).href;

export default {
  id: "mcp",
  title: "MCP servers",
  summary: "The tools and resources of the MCP servers a harness declares, offered to the agents that name them.",
  options: [
    {
      id: "mcpToolLoading",
      kind: "select",
      label: "Loading MCP tools",
      help: "Whether every MCP tool's schema is in every request, or the agent finds the ones it needs with mcp_tool_search first.",
      choices: [
        { id: "eager", label: "All at once", help: "Every tool of the agent's servers is in its tool list." },
        { id: "on-demand", label: "On demand", help: "Only mcp_tool_search is offered; the tools it finds join the agent's tool list." },
        { id: "auto-search", label: "When they would not fit", help: "All at once while their schemas fit a share of the window; on demand past it." },
      ],
      presets: { littlewhale: "auto-search", deepseek: "eager", kilo: "eager", unsloth: "auto-search" },
      from: { deepseek: "toolLoading (eager | on-demand, with mcp__<server>__load_tools)", kilo: "every MCP tool listed", unsloth: "MCP tool search past 10% of the window" },
    },
    {
      id: "mcpSearchSharePercent",
      kind: "slider",
      min: 1,
      max: 100,
      advanced: true,
      when: { option: "mcpToolLoading", is: ["auto-search"] },
      label: "Share of the window for MCP tools (%)",
      help: "Past this share of the model's context window, an agent's MCP tools are offered behind mcp_tool_search. A model whose window is not known gets every tool.",
      presets: { littlewhale: 5, deepseek: 10, kilo: 10, unsloth: 10 },
      from: { unsloth: "_MCP_TOOL_SEARCH_SHARE (0.10)" },
    },
    {
      id: "mcpApproval",
      kind: "select",
      label: "Asking before MCP calls",
      help: "Which MCP tool calls ask the user first. Risky verbs asks for a tool whose name deletes, runs, pays, or grants, or says nothing of what it does.",
      choices: [
        { id: "never", label: "Never", help: "MCP calls run as other tools do; the permission rules still apply. Risky: a server's tool may change anything it reaches." },
        { id: "always", label: "Always", help: "Every MCP call asks." },
        { id: "risky-verbs", label: "Risky verbs", help: "A call asks when its tool's name is not one that only reads." },
      ],
      presets: { littlewhale: "risky-verbs", deepseek: "never", kilo: "always", unsloth: "risky-verbs" },
      from: { deepseek: "workspace-write allows every tool", kilo: "permission <server>_*: ask", unsloth: "is_high_risk_tool_call (MCP name verbs)" },
    },
    {
      id: "mcpCallTimeoutSeconds",
      kind: "number",
      min: 1,
      max: 3600,
      unlimited: true,
      label: "MCP call time-out (seconds)",
      help: "How long one MCP tool call or resource read may take before the model is told it timed out.",
      presets: { littlewhale: 120, deepseek: 60, kilo: null, unsloth: 300 },
      from: { deepseek: "toolCallTimeoutMs (60,000)", kilo: "MCP SDK request timeout, reset by progress", unsloth: "call_tool_sync timeout (300 s)" },
    },
    {
      id: "mcpStdio",
      kind: "toggle",
      label: "Local MCP servers",
      help: "Whether servers that are local commands (stdio) are started. They run outside the OS sandbox, with the environment the process-environment feature gives.",
      presets: { littlewhale: true, deepseek: true, kilo: true, unsloth: false },
      from: { deepseek: "stdio transport", kilo: "local MCP servers", unsloth: "UNSLOTH_STUDIO_ALLOW_STDIO_MCP (off by default)" },
    },
    {
      id: "mcpImageResults",
      kind: "toggle",
      advanced: true,
      label: "Images from MCP tools",
      help: "Whether images an MCP tool returns reach a model that reads images. Off, or for a model that does not, a note replaces each image.",
      presets: { littlewhale: true, deepseek: true, kilo: true, unsloth: true },
      from: { deepseek: "image results for image-capable routes", kilo: "MCP image content", unsloth: "MCP tool images (4 a call)" },
    },
  ],
  behaviors: [
    { id: "namespaced-names", text: "A server's tools reach the model as mcp__<server>__<tool>, each description led by [<title>]; a name that is not a valid function name (create issue) is normalized with a hash (mcp__srv__create_issue_<12 hex>).", on: "scripted" },
    { id: "agent-servers", text: "An agent is offered the tools of the servers it names in mcpServers and no others.", on: "scripted" },
    { id: "search-loads", text: "The tools mcp_tool_search finds are in the agent's next request.", on: "scripted" },
    { id: "listing-stable", text: "The listing in mcp_tool_search's description is the same, byte for byte, in every request of a session, even after a server adds a tool.", on: "scripted" },
    { id: "under-threshold", text: "Under auto-search, when the schemas fit the share, every tool is listed and mcp_tool_search hides none.", on: "scripted" },
    { id: "is-error", text: "A result the server marks isError reaches the model as text starting Error: , and the turn goes on.", on: "scripted" },
    { id: "unreachable", text: "A call to a server that stopped answering reaches the model as a sentence that it is not reachable and to tell the user, and the turn goes on.", on: "scripted" },
    { id: "start-failure", text: "A server that cannot be reached when the node opens is named in a notice, and its agents run without its tools.", on: "scripted" },
    { id: "structured-content", text: "Structured content that does not repeat the result's text is added to it as JSON.", on: "scripted" },
    { id: "list-changed", text: "A tool a server adds while the node runs is in the next request.", on: "scripted" },
    { id: "unlisted-resource", text: "Reading a resource URI the server neither lists nor matches with a template is refused.", on: "scripted" },
    { id: "binary-resource", text: "A binary resource is shown to the model as [binary <mime type>, not shown].", on: "scripted" },
    { id: "server-instructions", text: "A server's instructions join the system prompt of the agents given the server.", on: "scripted" },
    { id: "secrets-over-bridge", text: "A server's environment values and headers given to engine.open reach the server, and neither the patch file nor the runtime's environment.", on: "scripted" },
    { id: "process-environment", text: "A local server runs with the environment the process-environment feature gives the agent's processes: under allowlist its HOME is the environment's .littlewhale/home, and no credential of the engine reaches it.", on: "scripted" },
    { id: "ptc-programs", text: "Under tool-presentation's programs, a program calls an MCP tool, and the call is asked about as a direct call would be.", on: "scripted" },
  ],
  /**
   * The plugin in the preset of each agent that names an MCP server, the dynamic part of its tool surface, and
   * `mcp_tool_search` for an agent whose tools may be deferred and does not list it.
   * @param {{ definition: import("../../definition/types.mjs").Definition, options: Record<string, any>, paths: { environment: string }, routes: Record<string, string> }} input
   */
  compile({ definition, options, paths, routes = {} }) {
    const configs = new Map(definition.agents.map((agent) => [agent.id, agentConfig({ definition, agent, options, paths, routes })]));
    return {
      preset: (agent) => {
        const config = configs.get(agent.id);
        return config ? [{ id: "littlewhale-mcp", name: PLUGIN, config }] : [];
      },
      executor: (agent) => {
        const config = configs.get(agent.id);
        return config ? { dynamic: dynamicOf(config.servers) } : {};
      },
      tools: (agent) => (searchAddedFor(agent, configs.get(agent.id)) ? { mcp_tool_search: { from: "mcp_tool_search" } } : {}),
      notes: serverNotes(definition, options),
    };
  },
};
