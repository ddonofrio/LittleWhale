// The render family: tools that show something to the user. `present` runs on DeepSeek Harness's own `tool-present`
// plugin, mounted in the agent's preset, and the family's plugin (plugin.mjs) turns each presentation into a `show`
// event the client draws. The platform's `present` and `deliverable-file-references` rows stay off.

/** The family's plugin's file URL, as the patch names it. */
export const PLUGIN = new URL("./plugin.mjs", import.meta.url).href;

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
  ],
  /**
   * The rows of one agent's preset for the render tools it has.
   * @param {{ tools: string[] }} input
   */
  compile({ tools }) {
    const preset = [];
    if (tools.includes("present")) {
      preset.push({ id: "tool-present", name: "@deepseek-ai/dsh-tool-present" }, { id: "littlewhale-render", name: PLUGIN });
    }
    return { preset, surface: Object.fromEntries(tools.map((id) => [id, { from: id }])) };
  },
};
