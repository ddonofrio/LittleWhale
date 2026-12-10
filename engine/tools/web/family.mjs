// The web family: `web_fetch`, on DeepSeek Harness's own `tool-web` plugin, mounted in the agent's preset inside a
// group that holds the family's own web service (`dsh-web`) and its fetcher (`dsh-web-fetch-http`), so the
// platform's web row, whose search backends need a DeepSeek account, is not the one that answers. `web_search`
// joins this group once the engine has a search backend of its own.

/** The group's id in an agent's preset. */
export const GROUP_ID = "lw-web";

/**
 * The rows of an agent's preset for its web tools: an isolated web service that fetches over HTTP, and the tool
 * plugin with only the asked-for tools on.
 * @param {string[]} tools
 * @returns {object[]}
 */
export function webRows(tools) {
  return [
    {
      id: GROUP_ID,
      name: "cordis:group",
      group: true,
      isolate: { web: true },
      config: [
        { id: "lw-web-service", name: "@deepseek-ai/dsh-web", config: { fetchProvider: "http" } },
        { id: "lw-web-fetch-http", name: "@deepseek-ai/dsh-web-fetch-http" },
        { id: "lw-tool-web", name: "@deepseek-ai/dsh-tool-web", config: { fetch: tools.includes("web_fetch"), search: false } },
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
  ],
  /**
   * The rows of one agent's preset for the web tools it has.
   * @param {{ tools: string[] }} input
   */
  compile({ tools }) {
    return { preset: webRows(tools), surface: Object.fromEntries(tools.map((id) => [id, { from: id }])) };
  },
};
