// The context family: Kilo Code's `get_context_info` and `compact`, registered by the family's plugin (plugin.mjs)
// in the agent's preset. get_context_info reads the token-budget feature; compact schedules a compaction through the
// compaction-triggers feature, run when the agent's turn ends.

/** The family's plugin's file URL, as the patch names it. */
export const PLUGIN = new URL("./plugin.mjs", import.meta.url).href;

export default {
  id: "context",
  title: "Context",
  tools: [
    {
      id: "get_context_info", readOnly: true,
      classes: [
        { id: "valid", on: "scripted" },
        // The model declares no window: the limit and what remains are null.
        { id: "boundary", on: "scripted" },
        { id: "live", on: "live" },
      ],
    },
    {
      id: "compact",
      classes: [
        { id: "valid", on: "scripted" },
        // A second call before the turn ends schedules nothing more.
        { id: "boundary", on: "scripted" },
        // No compaction is mounted.
        { id: "failure", on: "scripted" },
        { id: "live", on: "live" },
      ],
    },
  ],
  /**
   * The row of one agent's preset that registers the family's tools it has.
   * @param {{ tools: string[] }} input
   */
  compile({ tools }) {
    return {
      preset: [{ id: "littlewhale-context", name: PLUGIN, config: { tools: [...tools] } }],
      surface: Object.fromEntries(tools.map((id) => [id, { from: id }])),
    };
  },
};
