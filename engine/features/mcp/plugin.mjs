// The mcp feature's Cordis plugin, mounted in the preset of each agent given an MCP server. It starts the agent's
// servers with DeepSeek Harness's MCP client (one instance each, in this preset's scope, so their tools, resources,
// and instructions reach this agent only): a local server with the environment the process-environment feature gives
// the agent's processes and its secrets from engine.open, asked of the host over the bridge; a remote one with its
// headers. Once they settle it registers `mcp_tool_search` (tools/mcp/search.mjs), which defers the servers' tools
// when the rules say so and loads what it finds as copies in the calling agent's own scope. Around each call it asks
// before an MCP tool the rules name, refuses a resource the server does not offer, and reshapes results: a server that
// does not answer, a time-out, structured content, images, binary resources. A server that cannot be reached is
// named to the user at the node's first model request. State is the closure's; loads are dropped with their agent.
import { DEFERS, LOADED } from "../../runtime/surface.mjs";
import { importDsh } from "../../runtime/dsh.mjs";
import { descriptionOf, EMPTY_QUERY_TEXT, LIMIT_DESCRIPTION, LISTING_SUMMARY_CHARS, loadedText, noMatchText, pick, QUERY_DESCRIPTION, rawNameOf, summaryOf, tooLargeText } from "../../tools/mcp/search.mjs";
import {
  approvalOf, defers, estimateTokens, failureText, localLaunch, prefixOf, resourceText, schemaTokens, SEARCH_TOOL, serverOfTool, startFailureText, STARTUP_TIMEOUT_MS,
  structuredAddition, unlistedText, uriAllowed, withoutImages,
} from "./rules.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-mcp";

/** The tool registry, and the bridge, through which the host gives each server's secrets. */
export const inject = ["tools", "littlewhale"];

/** The text of a content list's text blocks. */
const textOf = (content) => (content ?? []).filter((block) => block?.type === "text").map((block) => block.text).join("\n");

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {ReturnType<typeof import("./rules.mjs").agentConfig>} config
 */
export async function apply(ctx, config) {
  const [McpClient, { scopeOf, createScope }, { scrubbedParentEnv }, { defineTool }, { HarnessError }] = await Promise.all([
    importDsh("mcp/mcp-client/lib/index.js"),
    importDsh("core/scope/lib/index.js"),
    importDsh("subprocess/subprocess/lib/index.js"),
    importDsh("core/tools/lib/index.js"),
    importDsh("llm/llm/lib/index.js"),
  ]);
  const scope = scopeOf(ctx);
  const bridge = ctx.littlewhale;
  /** Sentences for the user, told at the node's first model request, when the client is listening. */
  const untold = [];

  /** Start one server; resolves whether it connected and listed its tools. */
  async function start(server) {
    const secrets = await bridge.hostRequest("mcp-secrets", { server: server.name }).catch(() => ({ env: {}, headers: {} }));
    const common = { serverName: server.name, toolCallTimeoutMs: config.callTimeoutMs, startupTimeoutMs: STARTUP_TIMEOUT_MS, failOnStartupError: true, toolLoading: "eager" };
    let input;
    if (server.transport === "stdio") {
      const processes = process.platform === "win32" ? null : ctx.get("littlewhaleProcessEnvironment");
      const shaped = processes?.launch(config.preset) ?? null;
      const launch = localLaunch({ command: server.command, args: server.args, inherited: Object.keys(scrubbedParentEnv()), shaped: shaped?.env ?? null, prelude: shaped?.prelude ?? null, secrets: secrets.env ?? {} });
      input = { ...common, transport: "stdio", command: launch.command, args: launch.args, env: launch.env, cwd: server.cwd };
    } else {
      input = { ...common, transport: "streamable-http", url: server.url, headers: secrets.headers ?? {} };
    }
    const fiber = ctx.plugin(McpClient, McpClient.Config(input));
    try {
      await fiber.await();
      return true;
    } catch (error) {
      const cause = error?.cause ?? error;
      untold.push(startFailureText(server.name, cause?.message ?? String(cause)));
      return false;
    }
  }

  const outcomes = await Promise.all(config.servers.map((server) => start(server)));
  const servers = config.servers.filter((_, index) => outcomes[index]);
  const prefixes = servers.map((server) => prefixOf(server.name));
  const isMcp = (name) => prefixes.some((prefix) => name.startsWith(prefix));
  /** The MCP tools of this agent's servers, as the preset registers them now. */
  const mcpTools = () => ctx.tools.definitions(scope).filter((tool) => isMcp(tool.name) && !tool[LOADED]);

  ctx.on("agent/request", (payload, next) => {
    for (const text of untold.splice(0)) bridge.emit("notice", { level: "warn", feature: "mcp", text });
    return next();
  });

  // An agent without the resource tools is not told which servers they reach (mcp-resources' prompt section).
  if (!config.resourceTools) {
    ctx.inject(["systemPrompt"], (inner) => {
      inner.systemPrompt.section({ name: "mcp-resource-servers", order: inner.systemPrompt.getSectionOrder("MCP_SERVERS"), interpolate: false, text: () => "" });
    });
  }

  // ---- mcp_tool_search ----
  if (config.searchTool && servers.length) {
    let window = config.window;
    if (!window && config.route && !config.route.startsWith("lw-")) {
      window = (await ctx.get("llm")?.resolveModelInfo(config.route, config.model).catch(() => null))?.contextWindow ?? null;
    }
    const listed = mcpTools();
    const deferred = defers({ loading: config.loading, sharePercent: config.sharePercent, window, tokens: schemaTokens(listed) });
    const groups = servers.map((server) => ({
      title: server.title,
      tools: listed.filter((tool) => tool.name.startsWith(prefixOf(server.name))).map((tool) => ({ name: rawNameOf(tool.name), summary: summaryOf(tool.description ?? "", LISTING_SUMMARY_CHARS) })),
    }));
    const budget = window ? (window * config.sharePercent) / 100 : null;
    const tokensOf = (tool) => schemaTokens([tool]);

    /** Each agent's loaded copies, in its own scope. */
    const loads = new Map();
    const loadFor = (agent, found) => {
      let entry = loads.get(agent);
      if (!entry) {
        entry = { scope: createScope(ctx, agent), copies: new Map() };
        loads.set(agent, entry);
      }
      for (const tool of found) {
        if (entry.copies.has(tool.name)) continue;
        entry.copies.set(tool.name, { origin: tool, dispose: entry.scope.ctx.tools.register({ ...tool, [LOADED]: true }) });
      }
    };
    // A server that lists its tools again replaces their definitions: each loaded copy follows its original, and
    // goes when the original does.
    let refreshing = false;
    ctx.on("tools/change", () => {
      if (refreshing || !loads.size) return;
      refreshing = true;
      try {
        for (const entry of loads.values()) {
          for (const [toolName, copy] of entry.copies) {
            const current = ctx.tools.get(toolName, scope);
            if (current === copy.origin) continue;
            copy.dispose();
            if (current && !current[LOADED]) entry.copies.set(toolName, { origin: current, dispose: entry.scope.ctx.tools.register({ ...current, [LOADED]: true }) });
            else entry.copies.delete(toolName);
          }
        }
      } finally {
        refreshing = false;
      }
    });
    ctx.on("agent/disposed", ({ agent }) => {
      const entry = loads.get(agent);
      loads.delete(agent);
      void entry?.scope.dispose();
    });

    const tool = defineTool({
      name: SEARCH_TOOL,
      description: descriptionOf(groups, budget, estimateTokens),
      parameters: {
        query: { type: "string", required: true, description: QUERY_DESCRIPTION },
        limit: { type: "integer", description: LIMIT_DESCRIPTION },
      },
      output: { schema: { type: "string" }, render: (_args, value) => [{ type: "text", text: value }] },
      async execute(args, exec) {
        if (typeof args.query !== "string" || !args.query.trim()) throw new HarnessError(EMPTY_QUERY_TEXT, "INVALID_ARGS");
        const { found, tooLarge } = pick({ tools: mcpTools(), query: args.query, limit: args.limit, window, tokensOf });
        if (!found.length && tooLarge.length) throw new HarnessError(tooLargeText(tooLarge.map((item) => item.name)), "MCP_TOOLS_TOO_LARGE");
        if (!found.length) return noMatchText(args.query);
        if (deferred && exec.agent) loadFor(exec.agent, found);
        return loadedText(found);
      },
    });
    if (deferred) tool[DEFERS] = prefixes;
    ctx.tools.register(tool);
  }

  // ---- before a call ----
  ctx.on("tools/pre-execute", async (exec, next) => {
    const args = exec.arguments ?? {};
    if (exec.name === "read_mcp_resource" && servers.some((server) => server.name === args.server)) {
      const refusal = await unlistedRefusal(exec, args);
      if (refusal) return { kind: "deny", reason: refusal };
      return next();
    }
    const server = serverOfTool(exec.name, servers);
    if (!server) return next();
    const reason = approvalOf({ tool: exec.name, args, approval: config.approval, server: server.name });
    if (!reason) return next();
    // The other rules decide first: a call they refuse or ask about is theirs.
    const inner = await next();
    if (inner.kind !== "allow") return inner;
    // Looked up when needed: the approval-flow feature may not be mounted.
    const approvals = ctx.get("littlewhaleApprovals");
    if (exec.agent && approvals?.allows(exec.agent, exec.name, ["*"])) return inner;
    approvals?.describe(exec.callId, { permission: exec.name, patterns: ["*"], always: ["*"] });
    return { kind: "ask", reason, displayReason: { en: reason } };
  });

  /** Why a resource read is refused, or null: its URI is neither listed nor matched by a template. */
  async function unlistedRefusal(exec, args) {
    if (typeof args.uri !== "string") return null;
    const list = async (toolName, field) => {
      const definition = ctx.tools.get(toolName, exec.agent ?? scope);
      const value = await definition?.execute({ server: args.server }, exec);
      return Array.isArray(value?.[field]) ? value[field] : [];
    };
    try {
      const [resources, templates] = await Promise.all([list("list_mcp_resources", "resources"), list("list_mcp_resource_templates", "resourceTemplates")]);
      return uriAllowed(args.uri, resources, templates) ? null : unlistedText(args.uri, args.server);
    } catch {
      // The server cannot list: the read itself says what is wrong.
      return null;
    }
  }

  // ---- after a call ----
  ctx.on("tools/post-execute", async (exec, result, next) => {
    const decision = await next();
    if (decision?.kind === "block") return decision;
    const args = exec.arguments ?? {};
    if (exec.name === "read_mcp_resource" && !result.isError && servers.some((server) => server.name === args.server) && result.value !== undefined) {
      return { ...decision, kind: "accept", content: [{ type: "text", text: resourceText(args.server, result.value) }] };
    }
    if (!serverOfTool(exec.name, servers)) return decision;
    if (result.isError) {
      const text = failureText({ tool: exec.name, code: result.error?.info?.code, message: result.error?.message, timeoutSeconds: config.callTimeoutSeconds });
      return text ? { kind: "block", feedback: [{ type: "text", text }], ...(result.error?.info ? { info: result.error.info } : {}) } : decision;
    }
    let content = decision?.content ?? result.content ?? [];
    let changed = false;
    if (!config.imageResults) {
      const stripped = withoutImages(content);
      if (stripped) [content, changed] = [stripped, true];
    }
    const addition = structuredAddition(textOf(content), result.value?.structuredContent);
    if (addition) [content, changed] = [[...content, { type: "text", text: addition }], true];
    return changed ? { ...decision, kind: "accept", content } : decision;
  });
}
