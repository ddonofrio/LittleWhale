// The planning family: an agent's own plan, `todo_write`, on DeepSeek Harness's `tool-todo` plugin, and the other
// agents' plans, `read_plans`, on the family's plugin (plugin.mjs). Both are mounted in the agent's preset. Whether
// a plan may have several steps in progress is the todo-list feature's `todoParallelInProgress`, which may differ
// per agent; a swarm's access table decides who may write and read plans (features/swarm-shared-state/access.mjs),
// and a tool it withholds is left out with a note. `exit_plan_mode` (exit-plan-mode.mjs) presents a plan made in
// plan mode for the user's review; it is offered only to an agent the plan-mode feature gives plan mode. The four
// task tools of an agent with a Smart Planner are listed here, as every library tool is by its family; the feature
// gives them to each agent that has a planner, whether or not it lists them (features/smart-planner/feature.mjs).
import { planModeOf } from "../../features/plan-mode/feature.mjs";
import { plannerOf, TASK_TOOLS } from "../../features/smart-planner/feature.mjs";
import { accessRefusal } from "../../features/swarm-shared-state/access.mjs";

/** The family's plugin's file URL, as the patch names it. */
export const PLUGIN = new URL("./plugin.mjs", import.meta.url).href;

/** exit_plan_mode's plugin's file URL. */
export const EXIT_PLUGIN = new URL("./exit-plan-mode.mjs", import.meta.url).href;

/** Why exit_plan_mode is withheld from an agent without plan mode, as a note gives it after "it needs". */
export const NO_PLAN_MODE = "the harness does not give it plan mode (planMode is off)";

/** Why a task tool is withheld from an agent without a planner, as a note gives it after "it needs". */
export const NO_PLANNER = "the harness does not give it a planner (smartPlanner is off)";

const VALID = { id: "valid", on: "scripted" };
const LIVE = { id: "live", on: "live" };
const BOUNDARY = { id: "boundary", on: "scripted" };

/**
 * The todo-list feature's options for one agent: the harness's, with the agent's own over them.
 * @param {import("../../definition/types.mjs").Definition} definition
 * @param {import("../../definition/types.mjs").Agent} agent
 * @param {Record<string, Record<string, unknown>>} options
 * @returns {{ todoParallelInProgress: boolean }}
 */
export function todoOptions(definition, agent, options) {
  return { todoParallelInProgress: false, ...options["todo-list"], ...definition.agentOptions?.[agent.id]?.["todo-list"] };
}

export default {
  id: "planning",
  title: "Planning",
  tools: [
    { id: "todo_write", when: "it is in no swarm, or its swarm gives it Write access to Plans", classes: [VALID, { id: "invalid-arguments", on: "scripted" }, BOUNDARY, LIVE] },
    { id: "read_plans", when: "its swarm gives it Read access to Plans", readOnly: true, classes: [VALID, { id: "failure", on: "scripted" }, BOUNDARY, LIVE] },
    {
      id: "exit_plan_mode", when: "the harness gives it plan mode (plan-mode planMode)",
      readOnly: true,
      needs: { client: "questions" },
      classes: [
        VALID,
        // Without the capability, or without plan mode, the tool is not offered and a note says why.
        { id: "unavailable", on: "scripted" },
        // A plan without a heading.
        { id: "invalid-arguments", on: "scripted" },
        // Called outside plan mode.
        { id: "failure", on: "scripted" },
        LIVE,
      ],
    },
    ...TASK_TOOLS.map((id) => ({
      id,
      when: "the harness gives it a planner (smart-planner smartPlanner), which gives it the tool without its listing it",
      readOnly: true,
      // Before the planner wrote a task; how a small model uses them is seen in Mini Coder's own runs.
      classes: [VALID, { id: "invalid-arguments", on: "scripted" }, { id: "no-task", on: "scripted" }, ...(id === "leave_pending" ? [{ id: "repeated", on: "scripted" }] : [])],
    })),
  ],
  /**
   * The rows of one agent's preset for the planning tools it has, and a note for each its swarm withholds.
   * @param {{ definition: import("../../definition/types.mjs").Definition, agent: import("../../definition/types.mjs").Agent, tools: string[], options: Record<string, any> }} input
   */
  compile({ definition, agent, tools, options }) {
    const notes = [];
    const offered = [];
    for (const id of tools) {
      if (TASK_TOOLS.includes(id)) {
        if (!plannerOf(definition, agent, options)) notes.push(`The tool ${id} is not offered to ${agent.name}: ${NO_PLANNER}.`);
        continue;
      }
      const reason = id === "exit_plan_mode" ? (planModeOf(definition, agent, options) ? null : NO_PLAN_MODE) : accessRefusal(definition, agent, id);
      if (reason) notes.push(`The tool ${id} is not offered to ${agent.name}: ${reason}.`);
      else offered.push(id);
    }
    const preset = [];
    if (offered.includes("todo_write")) {
      preset.push({ id: "tool-todo", name: "@deepseek-ai/dsh-tool-todo", config: { allowParallelInProgress: todoOptions(definition, agent, options).todoParallelInProgress } });
    }
    if (offered.includes("read_plans")) preset.push({ id: "littlewhale-planning-tools", name: PLUGIN });
    if (offered.includes("exit_plan_mode")) preset.push({ id: "littlewhale-exit-plan-mode", name: EXIT_PLUGIN });
    return { preset, surface: Object.fromEntries(offered.map((id) => [id, { from: id }])), notes };
  },
};
