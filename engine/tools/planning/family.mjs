// The planning family: an agent's own plan, `todo_write`, on DeepSeek Harness's `tool-todo` plugin, and the other
// agents' plans, `read_plans`, on the family's plugin (plugin.mjs). Both are mounted in the agent's preset. Whether
// a plan may have several steps in progress is the todo-list feature's `todoParallelInProgress`, which may differ
// per agent; a swarm's access table decides who may write and read plans (features/swarm-shared-state/access.mjs),
// and a tool it withholds is left out with a note.
import { accessRefusal } from "../../features/swarm-shared-state/access.mjs";

/** The family's plugin's file URL, as the patch names it. */
export const PLUGIN = new URL("./plugin.mjs", import.meta.url).href;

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
    { id: "todo_write", classes: [VALID, { id: "invalid-arguments", on: "scripted" }, BOUNDARY, LIVE] },
    { id: "read_plans", readOnly: true, classes: [VALID, { id: "failure", on: "scripted" }, BOUNDARY, LIVE] },
  ],
  /**
   * The rows of one agent's preset for the planning tools it has, and a note for each its swarm withholds.
   * @param {{ definition: import("../../definition/types.mjs").Definition, agent: import("../../definition/types.mjs").Agent, tools: string[], options: Record<string, any> }} input
   */
  compile({ definition, agent, tools, options }) {
    const notes = [];
    const offered = [];
    for (const id of tools) {
      const reason = accessRefusal(definition, agent, id);
      if (reason) notes.push(`The tool ${id} is not offered to ${agent.name}: ${reason}.`);
      else offered.push(id);
    }
    const preset = [];
    if (offered.includes("todo_write")) {
      preset.push({ id: "tool-todo", name: "@deepseek-ai/dsh-tool-todo", config: { allowParallelInProgress: todoOptions(definition, agent, options).todoParallelInProgress } });
    }
    if (offered.includes("read_plans")) preset.push({ id: "littlewhale-planning-tools", name: PLUGIN });
    return { preset, surface: Object.fromEntries(offered.map((id) => [id, { from: id }])), notes };
  },
};
