// The workflow family: `workflow`, which runs a model-written script that starts and collects subagents, and
// `ralph`, which runs a loop of fresh subagents on one objective until one reports it complete. Both run on DeepSeek
// Harness's own plugins (`tool-workflow`, the experimental `tool-ralph`), mounted in the agent's preset inside a
// group that holds the family's own workflow engine (`workflow-ptc`). The engine runs scripts in Node processes
// under the node's sandbox (the platform's `ptc-runtime`) and starts each subagent through the platform's `spawn`
// provider, so the children run on their parent's preset and model. A background workflow needs the job tools to be
// read, so it is offered only to an agent that has them (the jobs family). Each Ralph round reports through
// `structured_output`, which a child sees only when its parent's agent has it (the agents family), so `ralph` is
// offered only to an agent that has `structured_output` too.
import { hasJobTools } from "../jobs/family.mjs";

/** The group's id in an agent's preset. */
export const GROUP_ID = "lw-workflow";

/** The subagent provider every workflow and Ralph round starts its children with: a fresh child in this process. */
export const PROVIDER = "spawn";

/** Rounds one Ralph run may take at most, as DeepSeek Harness's Ralph bundle sets it (experimental/ralph-bundle). */
export const RALPH_MAX_ROUNDS = 64;

/**
 * The rows of an agent's preset for its workflow tools.
 * @param {{ agent: { tools: string[] }, tools: string[] }} input
 * @returns {object[]}
 */
export function workflowRows({ agent, tools }) {
  const config = [{ id: "lw-workflow-engine", name: "@deepseek-ai/dsh-workflow-ptc", config: { provider: PROVIDER } }];
  if (tools.includes("workflow")) config.push({ id: "lw-tool-workflow", name: "@deepseek-ai/dsh-tool-workflow", config: { enableRunInBackground: hasJobTools(agent) } });
  if (tools.includes("ralph")) config.push({ id: "lw-tool-ralph", name: "@deepseek-ai/dsh-tool-ralph", config: { subagentProvider: PROVIDER, maxRounds: RALPH_MAX_ROUNDS } });
  return [{ id: GROUP_ID, name: "cordis:group", group: true, isolate: { workflowEngine: true }, config }];
}

export default {
  id: "workflow",
  title: "Workflows",
  tools: [
    {
      id: "workflow",
      classes: [
        { id: "valid", on: "scripted" },
        { id: "args", on: "scripted" },
        { id: "background", on: "scripted" },
        { id: "invalid-arguments", on: "scripted" },
        { id: "failure", on: "scripted" },
        { id: "boundary", on: "scripted" },
        { id: "live", on: "live" },
      ],
    },
    {
      id: "ralph", when: "it also has structured_output, through which each round reports",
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
   * The rows of one agent's preset for the workflow tools it has.
   * @param {{ agent: { tools: string[] }, tools: string[] }} input
   */
  compile({ agent, tools }) {
    const notes = [];
    let offered = tools;
    if (tools.includes("ralph") && !agent.tools.includes("structured_output")) {
      offered = tools.filter((id) => id !== "ralph");
      notes.push(`The tool ralph is not offered to ${agent.name ?? agent.id}: its rounds report through structured_output, which the agent does not have.`);
    }
    if (!offered.length) return { notes };
    return { preset: workflowRows({ agent, tools: offered }), surface: Object.fromEntries(offered.map((id) => [id, { from: id }])), notes };
  },
};
