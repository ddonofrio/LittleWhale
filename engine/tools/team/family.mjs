// The team family: the shared task board of an agent and the subagents it starts, `team_task_create`,
// `team_task_get`, `team_task_list`, and `team_task_update`, on DeepSeek Harness's own `tool-agent-team` plugin,
// mounted in the preset of each agent that has them. The board is the platform's `agent-team` service. Team mode,
// which DeepSeek Harness's interface switches on, is turned on for every root session by the family's plugin
// (plugin.mjs) at the root. Teammates are started and reached with the agents family's tools.

/** The family's plugin's file URL, as the patch names it. */
export const PLUGIN = new URL("./plugin.mjs", import.meta.url).href;

const VALID = { id: "valid", on: "scripted" };
const LIVE = { id: "live", on: "live" };

export default {
  id: "team",
  title: "Team task board",
  tools: [
    { id: "team_task_create", classes: [VALID, { id: "invalid-arguments", on: "scripted" }, { id: "boundary", on: "scripted" }, LIVE] },
    { id: "team_task_get", readOnly: true, classes: [VALID, { id: "failure", on: "scripted" }, LIVE] },
    { id: "team_task_list", readOnly: true, classes: [VALID, { id: "filters", on: "scripted" }, LIVE] },
    { id: "team_task_update", classes: [VALID, { id: "invalid-arguments", on: "scripted" }, { id: "failure", on: "scripted" }, LIVE] },
  ],
  /**
   * The rows for one agent's team tools: the tools in its preset, and the plugin that turns Team mode on at the
   * root (the same row for every agent, mounted once).
   * @param {{ tools: string[] }} input
   */
  compile({ tools }) {
    return {
      root: [{ id: "littlewhale-team-mode", name: PLUGIN }],
      preset: [{ id: "tool-agent-team", name: "@deepseek-ai/dsh-tool-agent-team" }],
      surface: Object.fromEntries(tools.map((id) => [id, { from: id }])),
    };
  },
};
