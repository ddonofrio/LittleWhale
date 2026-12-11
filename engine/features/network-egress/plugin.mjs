// The network-egress feature's Cordis plugin, at the root of a node. It provides `littlewhaleEgress`, which the
// os-sandbox feature's launcher asks, for each launch, how the agent's processes reach the network: directly, or
// through an egress proxy (proxy.mjs) that refuses what the agent's `shellNetwork` forbids, one proxy per agent,
// started at its first launch and closed with the plugin. Before a web tool's call (`tools/pre-execute`) it applies
// the website policy (rule.mjs) to the addresses the tool declares; it states the policy once in the system prompt of
// an agent with any web tool, `web_search` included, and it hides the web tools from an agent whose network is
// denied.
import { mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { presetOf } from "../provider-connections/agent-models.mjs";
import { urlsOfCall } from "../../definition/arguments.mjs";
import { PRIVATE_TMP } from "../os-sandbox/rule.mjs";
import { startProxy } from "./proxy.mjs";
import { proxyEnvironment, RC_FILES, SEARCH_TOOLS, urlRefusal, websitePolicyPrompt } from "./rule.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-network-egress";

/** The tool pipeline, the presets, and the system prompt. */
export const inject = ["tools", "agentPresets", "systemPrompt"];

/** The system prompt section that states the website policy. */
export const SECTION = "littlewhale:website-policy";

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {{ environment: string, agents: Record<string, { shellNetwork: string, allowedHosts: string[], allowed: string[], blocked: string[], tools: string[] }>,
 *   fallback: string, tools: Record<string, { urls: string[] }> }} config
 */
export function apply(ctx, config) {
  const environment = realpathSync(config.environment);
  const entryOf = (preset) => config.agents[preset] ?? config.agents[config.fallback];
  // The web tools: those that declare addresses, and the search tools, whose backend scopes their queries.
  const webTools = new Set(Object.entries(config.tools ?? {}).filter(([id, declaration]) => declaration.urls?.length || SEARCH_TOOLS.includes(id)).map(([id]) => id));
  /** Each agent's proxy, by preset, as a promise, so concurrent launches share one. */
  const proxies = new Map();

  const proxyOf = (preset, entry) => {
    if (!proxies.has(preset)) {
      proxies.set(preset, (async () => {
        const rcFolder = join(environment, PRIVATE_TMP, "egress", preset);
        mkdirSync(rcFolder, { recursive: true, mode: 0o700 });
        for (const [file, text] of Object.entries(RC_FILES)) writeFileSync(join(rcFolder, file), text);
        const mode = entry.shellNetwork === "deny" ? "deny" : entry.shellNetwork;
        const proxy = await startProxy({ mode, allowedHosts: mode === "deny" ? [] : entry.allowedHosts });
        return { proxy, env: proxyEnvironment(proxy.url, rcFolder) };
      })());
    }
    return proxies.get(preset);
  };
  ctx.on("dispose", async () => {
    for (const pending of proxies.values()) await pending.then(({ proxy }) => proxy.close(), () => {});
  });

  ctx.provide("littlewhaleEgress", {
    /**
     * How one launch of an agent's process reaches the network.
     * @param {string | undefined} preset
     * @returns {Promise<{ mode: string, port?: number, env: Record<string, string> }>}
     */
    async launch(preset) {
      const entry = entryOf(preset);
      if (entry.shellNetwork === "allow") return { mode: "allow", env: {} };
      const { proxy, env } = await proxyOf(preset ?? config.fallback, entry);
      return { mode: entry.shellNetwork, port: proxy.port, env };
    },
  });

  ctx.on("tools/pre-execute", (exec, next) => {
    if (!webTools.has(exec.name) || !exec.agent) return next();
    const entry = entryOf(presetOf(ctx, exec.agent));
    for (const url of urlsOfCall(config.tools[exec.name], exec.arguments ?? {})) {
      const refusal = urlRefusal(url, { allowed: entry.allowed, blocked: entry.blocked });
      if (refusal) return { kind: "deny", reason: refusal };
    }
    return next();
  });

  ctx.systemPrompt.section({
    name: SECTION,
    order: ctx.systemPrompt.getSectionOrder("TOOL_WEB_FETCH") + 1,
    interpolate: false,
    text: (context) => {
      if (!context?.agent) return "";
      const entry = entryOf(presetOf(ctx, context.agent));
      return entry.tools.some((tool) => webTools.has(tool)) ? websitePolicyPrompt({ allowed: entry.allowed, blocked: entry.blocked }) : "";
    },
  });

  // An agent whose network is denied is not offered the tools that need it (Kilo Code).
  ctx.on("agent/created", ({ agent }) => {
    const entry = entryOf(presetOf(ctx, agent));
    if (entry.shellNetwork !== "deny") return;
    for (const tool of entry.tools.filter((id) => webTools.has(id))) {
      try {
        agent.ctx.tools.restrict({ deny: [tool] });
      } catch {
        // Nothing registered the tool for this agent.
      }
    }
  });
}
