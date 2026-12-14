// The network-egress feature: where an agent's tools may reach on the network. A shell's processes reach it
// directly, only public addresses, only listed hosts, or not at all, through an egress proxy the os-sandbox
// feature's launcher points them at (and, under OS isolation, holds them to); the web tools follow a website policy
// of allowed and blocked domains, which the system prompt states. Cloud metadata services are refused to both. The
// rules are rule.mjs, the proxy proxy.mjs; plugin.mjs applies them.
import { declaredTools } from "../environment/feature.mjs";
import { presetIdOf } from "../provider-connections/agent-models.mjs";
import { MAX_DOMAINS, normalizeList, SHELL_NETWORKS } from "./rule.mjs";

/** The plugin's file URL, as the patch names it. */
export const PLUGIN = new URL("./plugin.mjs", import.meta.url).href;

/** Told to the user when the feature is mounted without the launcher that applies its shell part. */
export const NO_LAUNCHER_NOTE = "network-egress holds shell commands to their network through the os-sandbox feature's launcher; without os-sandbox, only the web tools' website policy applies.";

const NETWORK_TEXT = {
  allow: ["Allow", "Commands reach any address."],
  "public-only": ["Public addresses only", "Commands go through a proxy that refuses loopback, private, link-local, and cloud metadata addresses."],
  allowlist: ["Listed hosts only", "Commands go through a proxy that admits only the allowed hosts (metadata services never)."],
  deny: ["None", "Commands reach no address, and the web tools are not offered."],
};

export default {
  id: "network-egress",
  title: "Network egress",
  summary: "Where shell commands and web tools may reach: public addresses, listed hosts, or nothing; allowed and blocked websites.",
  options: [
    {
      id: "shellNetwork",
      kind: "select",
      perAgent: true,
      label: "Shell network",
      help: "What a shell command's programs may reach. Under OS isolation (macOS) the sandbox lets them reach only the proxy; without it, programs that honor the proxy variables (curl, wget, pip, git) go through it and others may not.",
      choices: SHELL_NETWORKS.map((id) => ({ id, label: NETWORK_TEXT[id][0], help: NETWORK_TEXT[id][1] })),
      presets: { littlewhale: "public-only", deepseek: "allow", kilo: "allow", unsloth: "public-only" },
      from: { deepseek: "no network restriction", kilo: "sandbox network allow, deny, or proxy", unsloth: "egress proxy refusing metadata and local addresses" },
    },
    {
      id: "allowedHosts",
      kind: "list",
      perAgent: true,
      maxItems: MAX_DOMAINS,
      maxLength: 253,
      label: "Allowed hosts",
      help: "Hosts a command may reach under Listed hosts only: a domain (its subdomains too) or a glob such as *.github.com.",
      presets: { littlewhale: [], deepseek: [], kilo: [], unsloth: [] },
      from: { kilo: "sandbox allowed_hosts" },
      when: { option: "shellNetwork", is: ["allowlist"] },
    },
    {
      id: "websiteAllowedDomains",
      kind: "list",
      perAgent: true,
      maxItems: MAX_DOMAINS,
      maxLength: 253,
      label: "Allowed websites",
      help: "When not empty, the web tools fetch only these domains and their subdomains, and the system prompt says so.",
      presets: { littlewhale: [], deepseek: [], kilo: [], unsloth: [] },
      from: { unsloth: "websitePolicy.allowedDomains" },
    },
    {
      id: "websiteBlockedDomains",
      kind: "list",
      perAgent: true,
      maxItems: MAX_DOMAINS,
      maxLength: 253,
      label: "Blocked websites",
      help: "Domains (and their subdomains) the web tools never fetch; a blocked domain wins over an allowed one.",
      presets: { littlewhale: [], deepseek: [], kilo: [], unsloth: [] },
      from: { unsloth: "websitePolicy.blockedDomains" },
    },
  ],
  behaviors: [
    { id: "public-only", text: "Under public-only, curl of a metadata address or of a loopback address is refused by the proxy, and a public address is reached through it.", on: "scripted" },
    { id: "deny", text: "Under deny, any outbound connection from a shell call fails, and web_fetch is not offered.", on: "scripted" },
    { id: "allowlist", text: "Under allowlist, a listed host is reached through the proxy and any other is refused.", on: "scripted" },
    { id: "blocked-domain", text: "With example.com blocked, web_fetch of https://a.example.com returns Blocked: website access policy disallows a.example.com.", on: "scripted" },
    { id: "allowed-domains", text: "With only docs.python.org allowed, web_fetch of another site is refused and the system prompt holds the Only search or fetch these domains line.", on: "scripted" },
    { id: "credentials-url", text: "A URL with credentials (https://user:pw@host/) is refused with Blocked: URL credentials or encoded hostnames are not allowed.", on: "scripted" },
    { id: "metadata-refused", text: "web_fetch of a cloud metadata address is refused under every policy.", on: "scripted" },
    { id: "search-scoped", text: "web_search counts as a web tool: an agent with it, with or without web_fetch, reads the website policy once in its system prompt, its queries are scoped to the allowed domains, and refused results are dropped.", on: "scripted" },
  ],
  /**
   * The plugin's root row, and a note when the launcher is not mounted.
   * @param {{ definition: object, optionsFor: (agent: object) => Record<string, any>, paths: { environment: string }, families?: object[], declarations: (agent: object) => Record<string, object> }} input
   */
  compile({ definition, optionsFor, paths, families = [], declarations }) {
    const notes = definition.options?.["os-sandbox"] ? [] : [NO_LAUNCHER_NOTE];
    const agents = Object.fromEntries(definition.agents.map((agent) => {
      const own = optionsFor(agent);
      return [presetIdOf(agent.id), {
        shellNetwork: own.shellNetwork,
        allowedHosts: [...own.allowedHosts],
        allowed: normalizeList(own.websiteAllowedDomains),
        blocked: normalizeList(own.websiteBlockedDomains),
        tools: [...agent.tools],
        declarations: declarations(agent),
      }];
    }));
    return {
      root: [{ id: "littlewhale-network-egress", name: PLUGIN, config: { environment: paths.environment, agents, fallback: presetIdOf(definition.agents[0].id), tools: declaredTools(definition, families) } }],
      notes,
    };
  },
};
