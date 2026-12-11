// The todo-list feature: an agent's plan, the whole list `todo_write` replaces each time (DeepSeek Harness's
// `tool-todo`, mounted by the planning family), and whether more than one of its items may be in progress at once.
// Its plugin (plugin.mjs) keeps each session's last plan as a projection the planning family's read_plans reads.
// The rules are rules.mjs.

/** The plugin's file URL, as the patch names it. */
export const PLUGIN = new URL("./plugin.mjs", import.meta.url).href;

/** The tools that write or read plans. */
export const PLAN_TOOLS = ["todo_write", "read_plans"];

export default {
  id: "todo-list",
  title: "Todo list",
  summary: "An agent's plan: a list of steps it replaces whole as it works, which the client and the other agents can read.",
  options: [
    {
      id: "todoParallelInProgress",
      kind: "toggle",
      perAgent: true,
      label: "Several steps in progress",
      help: "Whether a plan may have more than one step in progress at once. Off, a plan with two steps in progress is refused, which keeps a small model working one step at a time.",
      presets: { littlewhale: false, deepseek: true, kilo: true, unsloth: false },
      from: { deepseek: "tool-todo allowParallelInProgress (true in its base bundle)", kilo: "todowrite: status not enforced", unsloth: "none: no todo list" },
    },
  ],
  behaviors: [
    { id: "replaces-whole-list", text: "A second todo_write replaces the first list whole: the plan holds only the second.", on: "scripted" },
    { id: "parallel-refused", text: "With todoParallelInProgress off, a list with two steps in progress is refused with a reason, and the plan keeps its last list.", on: "scripted" },
    { id: "survives-resume", text: "An agent's plan is still its plan after its session is continued.", on: "scripted" },
    { id: "invalid-status", text: "A step with a status other than pending, in_progress, or completed is refused by the tool's schema.", on: "scripted" },
  ],
  /**
   * The root row that keeps the plans, when an agent writes or reads one.
   * @param {{ definition: import("../../definition/types.mjs").Definition }} input
   */
  compile({ definition }) {
    if (!definition.agents.some((agent) => agent.tools.some((tool) => PLAN_TOOLS.includes(tool)))) return {};
    return { root: [{ id: "littlewhale-todos", name: PLUGIN }] };
  },
};
