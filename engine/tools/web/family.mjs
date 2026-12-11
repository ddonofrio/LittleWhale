// The web family: `web_fetch` and `web_search`, on DeepSeek Harness's own `tool-web` plugin, mounted in the agent's
// preset inside a group that holds the family's own web service (`dsh-web`), its fetcher (`dsh-web-fetch-http`),
// and, for `web_search`, the web-search feature's search provider, so the platform's web row, whose
// search backends need a DeepSeek account, is not the one that answers. Where the search reads is the
// web-search feature's options; the agent's website policy is the network-egress feature's.
import { MAX_RESULTS } from "../../features/web-search/search.mjs";
import { NETWORK_DENIED, searchRefusal, searchSettings, webPolicy } from "../../features/web-search/rules.mjs";

/** The group's id in an agent's preset. */
export const GROUP_ID = "lw-web";

/** The search provider plugin's file URL, as the patch names it. */
export const SEARCH_PROVIDER = new URL("../../features/web-search/provider.mjs", import.meta.url).href;

/**
 * The rows of an agent's preset for its web tools: an isolated web service that fetches over HTTP and searches
 * through the engine's provider, and the tool plugin with only the asked-for tools on.
 * @param {string[]} tools
 * @param {{ settings: import("../../features/web-search/backend.mjs").SearchSettings, policy: { allowed: string[], blocked: string[] } } | null} [search]
 *   the search provider's configuration, when the agent has `web_search`
 * @returns {object[]}
 */
export function webRows(tools, search = null) {
  const searching = tools.includes("web_search") && search !== null;
  return [
    {
      id: GROUP_ID,
      name: "cordis:group",
      group: true,
      isolate: { web: true },
      config: [
        { id: "lw-web-service", name: "@deepseek-ai/dsh-web", config: { fetchProvider: "http", ...(searching ? { searchProvider: "littlewhale" } : {}) } },
        { id: "lw-web-fetch-http", name: "@deepseek-ai/dsh-web-fetch-http" },
        ...(searching ? [{ id: "lw-web-search", name: SEARCH_PROVIDER, config: { settings: search.settings, policy: search.policy, maxResults: MAX_RESULTS } }] : []),
        {
          id: "lw-tool-web",
          name: "@deepseek-ai/dsh-tool-web",
          config: { fetch: tools.includes("web_fetch"), search: searching, ...(searching ? { searchMaxResults: MAX_RESULTS } : {}) },
        },
      ],
    },
  ];
}

export default {
  id: "web",
  title: "Web",
  tools: [
    {
      id: "web_fetch", urls: ["url"], readOnly: true,
      classes: [
        { id: "valid", on: "scripted" },
        { id: "invalid-arguments", on: "scripted" },
        { id: "failure", on: "scripted" },
        { id: "boundary", on: "scripted" },
        { id: "limits", on: "scripted" },
        { id: "live", on: "live" },
      ],
    },
    {
      id: "web_search", when: "its network is not denied (network-egress shellNetwork) and the search backend is set up (web-search)", readOnly: true,
      classes: [
        { id: "valid", on: "scripted" },
        // The encyclopedia answers when the results page finds nothing or fails.
        { id: "fallback", on: "scripted" },
        { id: "invalid-arguments", on: "scripted" },
        { id: "failure", on: "scripted" },
        // The website policy scopes the query and drops refused results; a denied network leaves the tool out.
        { id: "boundary", on: "scripted" },
        // Five results at most; a long result passes tool-result-limits.
        { id: "limits", on: "scripted" },
        { id: "live", on: "live" },
      ],
    },
  ],
  /**
   * The rows of one agent's preset for the web tools it has, and a note for a `web_search` the agent cannot be
   * offered.
   * @param {{ definition: import("../../definition/types.mjs").Definition, agent: import("../../definition/types.mjs").Agent, tools: string[], options: Record<string, any> }} input
   */
  compile({ definition, agent, tools, options }) {
    const notes = [];
    let offered = [...tools];
    let search = null;
    if (tools.includes("web_search")) {
      const settings = searchSettings(definition, agent, options);
      const { policy, network } = webPolicy(definition, agent, options);
      const refusal = network === "deny" ? NETWORK_DENIED : searchRefusal(settings);
      if (refusal) {
        notes.push(`The tool web_search is not offered to ${agent?.name ?? agent?.id}: ${refusal}.`);
        offered = offered.filter((id) => id !== "web_search");
      } else {
        search = { settings, policy };
      }
    }
    if (!offered.length) return { notes };
    return { preset: webRows(offered, search), surface: Object.fromEntries(offered.map((id) => [id, { from: id }])), notes };
  },
};
