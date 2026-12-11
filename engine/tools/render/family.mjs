// The render family: tools that show something to the user, which the client draws. `present` runs on DeepSeek
// Harness's own `tool-present` plugin, mounted in the agent's preset, and the family's plugin (plugin.mjs) turns each
// presentation into a `show` event the client draws. `chart` (Kilo Code's) and `render_html` (Unsloth Studio's) run
// in the family's tools plugin (tools-plugin.mjs) and are offered only to a node whose client says it draws charts
// or pages (`client.shows`). The platform's `present` and `deliverable-file-references` rows stay off.

/** The family's plugin's file URL, as the patch names it. */
export const PLUGIN = new URL("./plugin.mjs", import.meta.url).href;

/** The family's tools plugin's file URL. */
export const TOOLS_PLUGIN = new URL("./tools-plugin.mjs", import.meta.url).href;

/** What a client must say it shows (`client.shows`) to be given each tool the client draws. */
export const SHOWS = { chart: "chart", render_html: "html" };

/** A note for a tool the client cannot draw. */
export const NOT_SHOWN = (tool, agent, what) => `The tool ${tool} is not offered to ${agent}: it needs a client that shows ${what === "html" ? "HTML pages" : "charts"} (client.shows "${what}"), and this node's client does not.`;

export default {
  id: "render",
  title: "Render",
  tools: [
    {
      id: "present", paths: ["files[].path"], readOnly: true,
      classes: [
        { id: "valid", on: "scripted" },
        { id: "invalid-arguments", on: "scripted" },
        { id: "failure", on: "scripted" },
        { id: "limits", on: "scripted" },
        { id: "live", on: "live" },
      ],
    },
    {
      id: "chart", readOnly: true,
      classes: [
        { id: "valid", on: "scripted" },
        // A parameter group: an `area` chart, drawn as a filled line.
        { id: "area", on: "scripted" },
        // A client that does not show charts: the tool is not offered, and a note says why.
        { id: "unavailable", on: "scripted" },
        // A spec that is not JSON, or has no type or data.
        { id: "invalid-arguments", on: "scripted" },
        { id: "live", on: "live" },
      ],
    },
    {
      id: "render_html", readOnly: true,
      classes: [
        { id: "valid", on: "scripted" },
        // A page that reaches the network is marked so in its show event.
        { id: "network", on: "scripted" },
        { id: "unavailable", on: "scripted" },
        // Empty code.
        { id: "invalid-arguments", on: "scripted" },
        { id: "live", on: "live" },
      ],
    },
  ],
  /**
   * The rows of one agent's preset for the render tools it has, and a note for each tool its client cannot draw.
   * @param {{ agent: { name: string }, tools: string[], client?: { shows?: string[] } }} input
   */
  compile({ agent, tools, client }) {
    const shows = client?.shows ?? [];
    const notes = [];
    const offered = tools.filter((id) => {
      if (!SHOWS[id] || shows.includes(SHOWS[id])) return true;
      notes.push(NOT_SHOWN(id, agent?.name ?? "the agent", SHOWS[id]));
      return false;
    });
    const preset = [];
    if (offered.includes("present")) {
      preset.push({ id: "tool-present", name: "@deepseek-ai/dsh-tool-present" }, { id: "littlewhale-render", name: PLUGIN });
    }
    const drawn = offered.filter((id) => SHOWS[id]);
    if (drawn.length) preset.push({ id: "littlewhale-render-tools", name: TOOLS_PLUGIN, config: { tools: drawn } });
    return { preset, surface: Object.fromEntries(offered.map((id) => [id, { from: id }])), notes };
  },
};
