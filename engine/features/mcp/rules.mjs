// The mcp feature's rules, as plain functions: which servers an agent is given and how its plugin is configured; when
// an agent's MCP tools are deferred behind mcp_tool_search; which calls ask first; and the texts a model or a user
// reads about MCP: a server that does not answer, a call that timed out, structured content, a binary resource, an
// image that is not passed on, a resource that is not listed. plugin.mjs applies them. Texts ported from Unsloth
// Studio (AGPL-3.0, commit 2453070) name their source; `mcpIsHighRisk` is the risk-classifier feature's port.
import { isAbsolute, resolve } from "node:path";
import { mcpIsHighRisk } from "../risk-classifier/rule.mjs";
import { presetIdOf } from "../provider-connections/agent-models.mjs";

/** The tools of the mcp family that read a server's resources. */
export const RESOURCE_TOOLS = ["list_mcp_resources", "list_mcp_resource_templates", "read_mcp_resource"];

/** The tool that finds and loads deferred MCP tools. */
export const SEARCH_TOOL = "mcp_tool_search";

/** The longest a Node timer waits, in milliseconds: the time-out of a call that has none. */
export const NO_TIMEOUT_MS = 2_147_483_647;

/**
 * How long a server's first connection and tool listing may take before it is reported unreachable, in
 * milliseconds: DeepSeek Harness's MCP manager's `startupTimeoutMs` default (packages/mcp/mcp-manager/src/index.ts).
 */
export const STARTUP_TIMEOUT_MS = 30_000;

/**
 * Text counted as tokens: four characters a token, as Unsloth Studio prices text it cannot measure
 * (`_text_token_cost`, tools.py).
 * @param {string} text
 * @returns {number}
 */
export function estimateTokens(text) {
  return Math.ceil(String(text).length / 4);
}

/**
 * The tool-name prefix of a server's tools.
 * @param {string} server
 * @returns {string}
 */
export function prefixOf(server) {
  return `mcp__${server}__`;
}

/**
 * The servers of the definition an agent is given and the node starts: those it names, enabled, and local ones only
 * while `mcpStdio` is on.
 * @param {{ mcpServers?: object[] }} definition
 * @param {{ mcpServers?: string[] }} agent
 * @param {{ mcpStdio: boolean }} options
 * @returns {object[]}
 */
export function serversOf(definition, agent, options) {
  const names = agent.mcpServers ?? [];
  return (definition.mcpServers ?? []).filter((server) => names.includes(server.name) && server.enabled !== false && (server.transport !== "stdio" || options.mcpStdio));
}

/**
 * The configuration of the plugin in one agent's preset, or null when the agent is given no server that starts.
 * @param {{ definition: object, agent: object, options: Record<string, any>, paths: { environment: string }, routes: Record<string, string> }} input
 * @returns {object | null}
 */
export function agentConfig({ definition, agent, options, paths, routes }) {
  const servers = serversOf(definition, agent, options);
  if (!servers.length) return null;
  const model = agent.models[0];
  const loading = options.mcpToolLoading;
  return {
    agent: agent.id,
    preset: presetIdOf(agent.id),
    environment: paths.environment,
    servers: servers.map((server) =>
      server.transport === "stdio"
        ? { name: server.name, title: server.title, transport: "stdio", command: server.command, args: [...server.args], cwd: cwdOf(server.cwd, paths.environment) }
        : { name: server.name, title: server.title, transport: "http", url: server.url },
    ),
    loading,
    sharePercent: options.mcpSearchSharePercent,
    window: model?.contextWindow ?? null,
    route: model ? (routes[model.providerId] ?? null) : null,
    model: model?.modelId ?? null,
    approval: options.mcpApproval,
    callTimeoutMs: options.mcpCallTimeoutSeconds === null ? NO_TIMEOUT_MS : options.mcpCallTimeoutSeconds * 1000,
    callTimeoutSeconds: options.mcpCallTimeoutSeconds,
    imageResults: options.mcpImageResults,
    searchTool: loading !== "eager" || agent.tools.includes(SEARCH_TOOL),
    resourceTools: RESOURCE_TOOLS.some((id) => agent.tools.includes(id)),
  };
}

/** A local server's working folder: the environment when empty, a relative path inside it. */
function cwdOf(cwd, environment) {
  if (!cwd) return environment;
  return isAbsolute(cwd) ? cwd : resolve(environment, cwd);
}

/**
 * The dynamic part of an agent's tool surface: each server's tools, under its prefix, led by its title.
 * @param {{ name: string, title: string }[]} servers
 * @returns {{ prefix: string, label: string }[]}
 */
export function dynamicOf(servers) {
  return servers.map((server) => ({ prefix: prefixOf(server.name), label: `[${server.title}] ` }));
}

/**
 * Whether the feature adds `mcp_tool_search` to an agent: its tools may be deferred and it does not list the tool
 * (the family offers it then).
 * @param {{ tools: string[] }} agent
 * @param {{ loading: string } | null | undefined} config
 * @returns {boolean}
 */
export function searchAddedFor(agent, config) {
  return Boolean(config) && config.loading !== "eager" && !agent.tools.includes(SEARCH_TOOL);
}

/**
 * Told to the user when a local server is not started because `mcpStdio` is off.
 * @param {string} server
 * @returns {string}
 */
export function stdioOffNote(server) {
  return `The MCP server ${server} is not started: it is a local command, and this harness does not start local MCP servers (mcpStdio is off).`;
}

/**
 * Notes for the user about servers some agent names that will not start.
 * @param {{ agents: { mcpServers?: string[] }[], mcpServers?: object[] }} definition
 * @param {{ mcpStdio: boolean }} options
 * @returns {string[]}
 */
export function serverNotes(definition, options) {
  const named = new Set(definition.agents.flatMap((agent) => agent.mcpServers ?? []));
  return (definition.mcpServers ?? []).filter((server) => named.has(server.name) && server.enabled !== false && server.transport === "stdio" && !options.mcpStdio).map((server) => stdioOffNote(server.name));
}

/**
 * Told to the user when a server cannot be reached as the node opens: its agents run without its tools.
 * @param {string} server
 * @param {string} reason
 * @returns {string}
 */
export function startFailureText(server, reason) {
  return `The MCP server ${server} could not be reached, so its tools are not offered: ${reason}`;
}

/**
 * Whether an agent's MCP tools are deferred behind mcp_tool_search: always under `on-demand`; under `auto-search`
 * when their schemas take more than the share of a known window (Unsloth Studio's `_mcp_listing`).
 * @param {{ loading: string, sharePercent: number, window: number | null, tokens: number }} input
 * @returns {boolean}
 */
export function defers({ loading, sharePercent, window, tokens }) {
  if (loading === "on-demand") return true;
  if (loading !== "auto-search" || !window) return false;
  return tokens > (window * sharePercent) / 100;
}

/**
 * The tokens a set of tool definitions takes in a request.
 * @param {{ name: string, description?: string, parameters?: unknown }[]} definitions
 * @returns {number}
 */
export function schemaTokens(definitions) {
  return definitions.reduce((sum, tool) => sum + estimateTokens(JSON.stringify({ name: tool.name, description: tool.description ?? "", parameters: tool.parameters ?? {} })), 0);
}

/**
 * The server a tool name belongs to, among an agent's servers.
 * @param {string} name
 * @param {{ name: string }[]} servers
 * @returns {{ name: string, title?: string } | null}
 */
export function serverOfTool(name, servers) {
  return servers.find((server) => name.startsWith(prefixOf(server.name))) ?? null;
}

/**
 * Shown to the user asked to approve an MCP call.
 * @param {string} tool
 * @param {string} server
 * @param {boolean} risky  the tool's name is not one that only reads
 * @returns {string}
 */
export function askText(tool, server, risky) {
  return risky ? `${tool} calls the MCP server ${server}, and its name does not say it only reads.` : `${tool} calls the MCP server ${server}.`;
}

/**
 * Whether an MCP call asks first, and why.
 * @param {{ tool: string, args: Record<string, unknown>, approval: "never" | "always" | "risky-verbs", server: string }} input
 * @returns {string | null}  the reason, or null when it runs without asking
 */
export function approvalOf({ tool, args, approval, server }) {
  if (approval === "always") return askText(tool, server, false);
  if (approval === "risky-verbs" && mcpIsHighRisk(tool, args)) return askText(tool, server, true);
  return null;
}

/** Why the server did not answer the connection: Unsloth Studio's `UNREACHABLE_SERVER`, mcp_client.py. */
export const UNREACHABLE_SERVER = "the MCP server is not reachable (nothing answered the connection)";

/** What the model should do about it: Unsloth Studio's `UNREACHABLE_ADVICE`, mcp_client.py. */
export const UNREACHABLE_ADVICE = "It is probably not running. Tell the user to start it; waiting or calling it again will not help until it runs.";

/** DeepSeek Harness's MCP error codes for a request that never reached a live server. */
const UNREACHABLE_CODES = new Set(["MCP_SERVER_UNAVAILABLE", "MCP_CONNECTION_CLOSED"]);

/** Connection failures in a request's error text, as Unsloth Studio's `server_unreachable` recognizes them. */
const UNREACHABLE_TEXT = /ECONNREFUSED|ECONNRESET|EHOSTUNREACH|ENOTFOUND|fetch failed|connect error|All connection attempts failed/i;

/**
 * What the model reads instead of an MCP failure DeepSeek Harness reports, or null to keep its text: a server that
 * did not answer, or a call past the time-out, in Unsloth Studio's words (`call_tool_sync`, mcp_client.py), `Error: `
 * included, since the result replaces the failure's own text.
 * @param {{ tool: string, code?: string, message?: string, timeoutSeconds: number | null }} input
 * @returns {string | null}
 */
export function failureText({ tool, code, message = "", timeoutSeconds }) {
  if (code === "MCP_TIMEOUT" || /request timed out/i.test(message)) {
    return `Error: MCP tool '${tool}' timed out${timeoutSeconds ? ` after ${timeoutSeconds}s` : ""}`;
  }
  if (UNREACHABLE_CODES.has(code) || UNREACHABLE_TEXT.test(message)) return `Error: MCP tool '${tool}' did not run: ${UNREACHABLE_SERVER}. ${UNREACHABLE_ADVICE}`;
  return null;
}

/** Whether two JSON values are equal. */
function sameJson(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * The structured content to add after a result's text, or null when it repeats the text: the text is its JSON, or
 * the JSON of its one `result` field, as Unsloth Studio's `_mirrors_structured_result` (mcp_client.py) checks.
 * @param {string} text  the result's text
 * @param {unknown} structured
 * @returns {string | null}
 */
export function structuredAddition(text, structured) {
  if (structured === undefined || structured === null) return null;
  const wrapped = structured && typeof structured === "object" && !Array.isArray(structured) && Object.keys(structured).length === 1 && Object.hasOwn(structured, "result") ? structured.result : undefined;
  for (const part of [text, ...text.split("\n")]) {
    try {
      const decoded = JSON.parse(part);
      if (sameJson(decoded, structured) || (wrapped !== undefined && sameJson(decoded, wrapped))) return null;
    } catch {
      // Not JSON: it does not repeat the structured content.
    }
  }
  return JSON.stringify(structured);
}

/**
 * A binary resource, as the model reads it: Unsloth Studio's `[binary <mime>, not shown]` (mcp_client.py).
 * @param {string | undefined} mimeType
 * @returns {string}
 */
export function binaryText(mimeType) {
  return `[binary ${mimeType || "application/octet-stream"}, not shown]`;
}

/**
 * A resource result as the model reads it: DeepSeek Harness's `MCP server: <name>` line and JSON (render.ts of
 * mcp-resources), with each binary payload replaced by `binaryText`.
 * @param {string} server
 * @param {unknown} value  the canonical result
 * @returns {string}
 */
export function resourceText(server, value) {
  const rendered = JSON.stringify(value, (key, item) => {
    if (item && typeof item === "object" && !Array.isArray(item) && typeof item.blob === "string") {
      const { blob: _blob, ...rest } = item;
      return { ...rest, blob: binaryText(item.mimeType) };
    }
    return item;
  });
  return `MCP server: ${server}\n${rendered}`;
}

/**
 * A URI template as a regular expression: `{name}` is one path segment, `{+name}` and `{#name}` any text, other
 * operators (RFC 6570) the rest of the URI.
 * @param {string} template
 * @returns {RegExp}
 */
export function templatePattern(template) {
  let source = "";
  let last = 0;
  for (const match of template.matchAll(/\{([^}]*)\}/g)) {
    source += template.slice(last, match.index).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const operator = match[1][0];
    source += operator === "+" || operator === "#" ? ".*" : /[A-Za-z0-9_]/.test(operator ?? "") ? "[^/?#]+" : ".*";
    last = match.index + match[0].length;
  }
  source += template.slice(last).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`^${source}$`);
}

/**
 * Whether a resource URI may be read: the server lists it, or one of its templates matches it (Unsloth Studio reads
 * only listed URIs; DeepSeek Harness's tools also offer templates).
 * @param {string} uri
 * @param {{ uri: string }[]} resources
 * @param {{ uriTemplate: string }[]} templates
 * @returns {boolean}
 */
export function uriAllowed(uri, resources, templates) {
  if (resources.some((resource) => resource.uri === uri)) return true;
  return templates.some((template) => typeof template.uriTemplate === "string" && templatePattern(template.uriTemplate).test(uri));
}

/**
 * Sent to the model when it reads a resource the server does not offer.
 * @param {string} uri
 * @param {string} server
 * @returns {string}
 */
export function unlistedText(uri, server) {
  return `read_mcp_resource was refused: the MCP server ${server} lists no resource ${uri}, and none of its templates matches it. Read a URI list_mcp_resources gives, or fill in a template list_mcp_resource_templates gives.`;
}

/** What replaces an image an MCP tool returned when images are not passed on (mcpImageResults off). */
export const IMAGE_OMITTED = "[image omitted: this harness does not pass images from MCP tools to the model]";

/**
 * A result's content with each image replaced by `IMAGE_OMITTED`, joined to the text around it.
 * @param {object[]} content
 * @returns {object[] | null}  null when it holds no image
 */
export function withoutImages(content) {
  if (!content.some((block) => block?.type === "image")) return null;
  const texts = content.map((block) => (block?.type === "image" ? IMAGE_OMITTED : block?.type === "text" ? block.text : null)).filter((text) => text !== null);
  return [{ type: "text", text: texts.join("\n") }];
}

/**
 * How a local server is started so that it gets the environment an agent's processes get: the variables of the
 * runtime's scrubbed environment the agent's processes would not have are unset by `/usr/bin/env -u`, the agent's
 * own variables and the server's secrets go in its environment (never in its arguments), and the limits prelude
 * runs before it. DeepSeek Harness's client spawns the command with the runtime's scrubbed environment plus `env`.
 * @param {object} input
 * @param {string} input.command
 * @param {string[]} input.args
 * @param {string[]} input.inherited  the variable names DeepSeek Harness's client passes on (its scrubbed environment)
 * @param {{ clear: boolean, set: Record<string, string>, unset: string[] } | null} input.shaped  process-environment's
 *   environment of a launch, or null without that feature
 * @param {string | null} input.prelude  process-environment's limits prelude, ending in `exec "$@"`
 * @param {Record<string, string>} input.secrets  the server's environment values from engine.open
 * @returns {{ command: string, args: string[], env: Record<string, string> }}
 */
export function localLaunch({ command, args, inherited, shaped, prelude, secrets }) {
  if (!shaped) return { command, args, env: { ...secrets } };
  const env = { ...shaped.set, ...secrets };
  const unset = shaped.clear ? inherited.filter((name) => !Object.hasOwn(env, name)) : shaped.unset.filter((name) => !Object.hasOwn(env, name));
  const wrapper = [];
  if (unset.length) wrapper.push("/usr/bin/env", ...unset.flatMap((name) => ["-u", name]));
  if (prelude) wrapper.push("/bin/bash", "-c", prelude, "littlewhale-mcp");
  if (!wrapper.length) return { command, args, env };
  return { command: wrapper[0], args: [...wrapper.slice(1), command, ...args], env };
}
