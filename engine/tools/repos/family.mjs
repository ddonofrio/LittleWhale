// The repos family: Kilo Code's `repo_clone`, which clones or refreshes a remote repository into a cache, and
// `repo_overview`, which summarizes a cached repository or a folder. The cache is a folder inside the environment
// (repository.mjs `REPOS_FOLDER`), so an agent reads a clone with its file tools under the environment's rules, as
// it reads any file there. Cloning needs git and reaches the network: git runs in the sandbox, through the
// network-egress feature's proxy when that feature is mounted, the remote's host must pass its website policy, and
// an agent whose network that feature denies is not offered `repo_clone`. The family's plugin (plugin.mjs) runs
// both tools.

/** The family's plugin's file URL, as the patch names it. */
export const PLUGIN = new URL("./plugin.mjs", import.meta.url).href;

/** The network-egress feature's id. */
const EGRESS = "network-egress";

/**
 * An agent's network-egress options: its own, else the harness's; null when that feature is not part of the harness.
 * @param {{ options?: object, agentOptions?: object }} definition  completed from its preset
 * @param {{ id: string }} agent
 * @returns {{ shellNetwork: string, websiteAllowedDomains: string[], websiteBlockedDomains: string[] } | null}
 */
export function egressOf(definition, agent) {
  const harness = definition.options?.[EGRESS];
  if (!harness) return null;
  const own = definition.agentOptions?.[agent.id]?.[EGRESS] ?? {};
  return {
    shellNetwork: own.shellNetwork ?? harness.shellNetwork ?? "allow",
    websiteAllowedDomains: [...(own.websiteAllowedDomains ?? harness.websiteAllowedDomains ?? [])],
    websiteBlockedDomains: [...(own.websiteBlockedDomains ?? harness.websiteBlockedDomains ?? [])],
  };
}

/**
 * Sent to the user when an agent's network is denied, so `repo_clone` is not offered (Kilo Code offers no tool that
 * needs the network when it is denied).
 * @param {string} agentName
 * @returns {string}
 */
export function deniedNote(agentName) {
  return `The tool repo_clone is not offered to ${agentName}: its network is denied (network-egress shellNetwork is deny).`;
}

export default {
  id: "repos",
  title: "Repositories",
  tools: [
    {
      // `repository` names a remote, not a path, and not an http address the website rules could read; the plugin
      // applies the network-egress feature's website policy to the remote's host itself.
      id: "repo_clone", when: "its network is not denied (network-egress shellNetwork)", paths: [], urls: [], commands: [], readOnly: false,
      needs: { binary: "git" },
      classes: [
        { id: "valid", on: "scripted" },
        // refresh: an existing clone is fetched and reset; without it, reused as cached.
        { id: "refresh", on: "scripted" },
        // branch: a clone of one branch, in a folder of its own.
        { id: "branch", on: "scripted" },
        { id: "invalid-arguments", on: "scripted" },
        // A repository git cannot clone; a local file repository.
        { id: "failure", on: "scripted" },
        // The network-egress feature: a blocked host, a denied network, the proxy.
        { id: "boundary", on: "scripted" },
        { id: "unavailable", on: "scripted" },
        { id: "live", on: "live" },
      ],
    },
    {
      id: "repo_overview", paths: ["path"], urls: [], commands: [], readOnly: true,
      classes: [
        { id: "valid", on: "scripted" },
        // repository: a cached clone named by its reference.
        { id: "repository", on: "scripted" },
        { id: "invalid-arguments", on: "scripted" },
        // A repository not cloned, a missing folder, a file.
        { id: "failure", on: "scripted" },
        // A folder outside the environment, refused by the environment feature.
        { id: "boundary", on: "scripted" },
        // The structure stops at 200 lines.
        { id: "limits", on: "scripted" },
        { id: "live", on: "live" },
      ],
    },
  ],
  /**
   * The row of one agent's preset that registers the repository tools it has, or a note when its network is denied.
   * @param {{ definition: object, agent: { id: string, name: string }, tools: string[], paths: { environment: string } }} input
   */
  compile({ definition, agent, tools, paths }) {
    const egress = egressOf(definition, agent);
    const notes = [];
    let offered = tools;
    if (egress?.shellNetwork === "deny" && tools.includes("repo_clone")) {
      notes.push(deniedNote(agent.name));
      offered = tools.filter((id) => id !== "repo_clone");
    }
    if (!offered.length) return { notes };
    const website = egress ? { allowed: egress.websiteAllowedDomains, blocked: egress.websiteBlockedDomains } : null;
    return {
      preset: [{ id: "littlewhale-repos", name: PLUGIN, config: { environment: paths.environment, tools: [...offered], website } }],
      surface: Object.fromEntries(offered.map((id) => [id, { from: id }])),
      notes,
    };
  },
};
