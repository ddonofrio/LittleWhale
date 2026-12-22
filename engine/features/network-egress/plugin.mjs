// The network-egress feature's Cordis plugin, at the root of a node. It provides `littlewhaleEgress`, which the
// os-sandbox feature's launcher asks, for each launch, how the agent's processes reach the network: directly, or
// through an egress proxy (proxy.mjs) that refuses what the agent's `shellNetwork` forbids, one proxy per agent,
// started at its first launch and closed with the plugin. Before a web tool's call (`tools/pre-execute`; a tool
// alias's call as the call of its target it makes) it applies the website policy (rule.mjs) to the addresses the tool
// declares; it states the policy once in the system prompt of an agent with any web tool, `web_search` included, and
// it hides the web tools, and the aliases of them, from an agent whose network is denied.
import { realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { makeOwnFolder } from "../../own-folder.mjs";
import { presetOf } from "../provider-connections/agent-models.mjs";
import { callAsDeclared, urlsOfCall } from "../../definition/arguments.mjs";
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
 * @param {{ environment: string, agents: Record<string, { shellNetwork: string, allowedHosts: string[], allowed: string[], blocked: string[], tools: string[], declarations: Record<string, object> }>,
 *   fallback: string, tools: Record<string, { urls: string[] }> }} config
 */
export function apply(ctx, config) {
  const environment = realpathSync(config.environment);
  const entryOf = (preset) => config.agents[preset] ?? config.agents[config.fallback];
  /** The declarations of the tools of an agent's preset: its own, else those of the tools the agents have. */
  const declarationsOf = (preset) => config.agents[preset]?.declarations ?? config.tools;
  // A web tool declares addresses, or is a search tool, whose backend scopes its queries.
  const isWeb = (name, declaration) => Boolean(declaration?.urls?.length) || SEARCH_TOOLS.includes(name);
  // The web tools of the library.
  const webTools = new Set(Object.entries(config.tools ?? {}).filter(([id, declaration]) => isWeb(id, declaration)).map(([id]) => id));
  /** Each agent's proxy, by preset, as a promise, so concurrent launches share one. */
  const proxies = new Map();

  const proxyOf = (preset, entry) => {
    if (!proxies.has(preset)) {
      proxies.set(preset, (async () => {
        const rcFolder = makeOwnFolder(environment, `${PRIVATE_TMP}/egress/${preset}`, { mode: 0o700 });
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
    if (!exec.agent) return next();
    const preset = presetOf(ctx, exec.agent);
    // A call of a tool declared as another (an alias) is judged as the call of that tool it makes.
    const judged = callAsDeclared(declarationsOf(preset), exec.name, exec.arguments ?? {});
    if (!isWeb(judged.name, judged.declaration)) return next();
    const entry = entryOf(preset);
    for (const url of urlsOfCall(judged.declaration, judged.args)) {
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

  // An agent whose network is denied is not offered the tools that need it (Kilo Code), an alias with the tool it calls.
  ctx.on("agent/created", ({ agent }) => {
    const preset = presetOf(ctx, agent);
    const entry = entryOf(preset);
    if (entry.shellNetwork !== "deny") return;
    const declarations = declarationsOf(preset);
    const tools = [...new Set([...entry.tools, ...Object.keys(declarations)])];
    const needsNetwork = (id) => {
      const judged = callAsDeclared(declarations, id, {});
      return isWeb(judged.name, judged.declaration);
    };
    for (const tool of tools.filter(needsNetwork)) {
      try {
        agent.ctx.tools.restrict({ deny: [tool] });
      } catch {
        // Nothing registered the tool for this agent.
      }
    }
  });
}
