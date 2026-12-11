// The render family: tools that show something to the user, which the client draws. `present` runs on DeepSeek
// Harness's own `tool-present` plugin, mounted in the agent's preset, and the family's plugin (plugin.mjs) turns each
// presentation into a `show` event the client draws. `chart` (Kilo Code's) and `render_html` (Unsloth Studio's) run
// in the family's tools plugin (tools-plugin.mjs); each needs a client that draws its kind (`needs.shows`, checked by
// compile like every need). The platform's `present` and `deliverable-file-references` rows stay off.

/** The family's plugin's file URL, as the patch names it. */
export const PLUGIN = new URL("./plugin.mjs", import.meta.url).href;

/** The family's tools plugin's file URL. */
export const TOOLS_PLUGIN = new URL("./tools-plugin.mjs", import.meta.url).href;

/** The tools the client draws, which run in the tools plugin. */
const DRAWN = ["chart", "render_html"];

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
      id: "chart", needs: { shows: "chart" }, readOnly: true,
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
      id: "render_html", needs: { shows: "html" }, readOnly: true,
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
   * The rows of one agent's preset for the render tools it has: compile has left out those its client cannot draw.
   * @param {{ tools: string[] }} input
   */
  compile({ tools }) {
    const preset = [];
    if (tools.includes("present")) {
      preset.push({ id: "tool-present", name: "@deepseek-ai/dsh-tool-present" }, { id: "littlewhale-render", name: PLUGIN });
    }
    const drawn = tools.filter((id) => DRAWN.includes(id));
    if (drawn.length) preset.push({ id: "littlewhale-render-tools", name: TOOLS_PLUGIN, config: { tools: drawn } });
    return { preset, surface: Object.fromEntries(tools.map((id) => [id, { from: id }])) };
  },
};
