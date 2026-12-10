// The swarm-shared-state feature: what the agents of a swarm share besides messages. A swarm's table gives each of
// its agents None, Read, Write, or Read & Write access to the swarm's episodic memory, to the other agents' plans,
// and to their full context, compacted context, and dialogue (`swarms[].agents[].memory` in a definition;
// access.mjs). This feature's option decides whether agents are told of the episodic memory without asking; its
// plugin (plugin.mjs) keeps the memory, hands contexts over, and tells. The tools are the memory and planning
// families'.
import { accessTables, TOOL_ACCESS } from "./access.mjs";

/** The plugin's file URL, as the patch names it. */
export const PLUGIN = new URL("./plugin.mjs", import.meta.url).href;

/** The memory family's tools, which need this feature's plugin. */
export const MEMORY_TOOLS = Object.keys(TOOL_ACCESS).filter((id) => id !== "read_plans" && id !== "todo_write");

export default {
  id: "swarm-shared-state",
  title: "Shared memory",
  summary: "What the agents of a swarm share: an episodic memory kept across runs, and each other's contexts and dialogue, as the swarm's access table allows.",
  options: [
    {
      id: "memoryNotices",
      kind: "toggle",
      label: "Tell agents of the shared memory",
      help: "An agent whose swarm lets it read the episodic memory receives what the memory holds before its first step, and a short notice of each change another agent makes before its next step. Off, it learns of the memory only by reading it.",
      presets: { littlewhale: true, deepseek: false, kilo: false, unsloth: false },
      from: { deepseek: "none: no swarm memory", kilo: "shared agent board notices (shared_agent_board), appended to tool output", unsloth: "none" },
    },
  ],
  behaviors: [
    { id: "memory-shared", text: "A key one agent of the swarm writes, another agent of the swarm reads.", on: "scripted" },
    { id: "memory-across-runs", text: "The swarm's episodic memory outlasts the node: a later node of the same swarm reads what an earlier one wrote.", on: "scripted" },
    { id: "first-step-notice", text: "An agent that may read the memory receives what it holds before its first step.", on: "scripted" },
    { id: "change-notice-once", text: "A change one agent makes reaches every other agent that may read the memory as exactly one notice before its next step, and is not told back to the agent that made it.", on: "scripted" },
    { id: "no-access-no-notice", text: "An agent whose swarm gives it no read access to the memory receives no notice of it.", on: "scripted" },
    { id: "handover-running", text: "A context handed to a working agent replaces its conversation from its next step, in one replacement that names every replaced message, keeps every tool call with its result, and is priced for the token meter.", on: "scripted" },
    { id: "handover-idle", text: "A context handed to an agent that is not working waits, and the agent starts from it at its next step.", on: "scripted" },
    { id: "reset", text: "A reset agent continues from its system prompt and a message saying its conversation was reset.", on: "scripted" },
    { id: "departed-readable", text: "A stopped agent's dialogue, context, and plan stay readable by name after its node closes and a node of the same id opens again.", on: "scripted" },
    { id: "handover-after-reopen", text: "A context handed to an agent that is not running is the conversation it starts from when it is launched after its node was closed and opened again.", on: "scripted" },
  ],
  /**
   * The root row of the swarm state, when an agent may hear of the memory or has a memory tool.
   * @param {{ definition: import("../../definition/types.mjs").Definition, options: { memoryNotices: boolean }, paths: { swarmMemory: string } }} input
   */
  compile({ definition, options, paths }) {
    // The plan tools need the plugin too: it records the plans stopped agents leave.
    const used = options.memoryNotices || definition.agents.some((agent) => agent.tools.some((tool) => tool in TOOL_ACCESS));
    if (!used) return {};
    return {
      root: [{ id: "littlewhale-swarm-state", name: PLUGIN, config: { folder: paths.swarmMemory, nodeFolder: paths.node, notices: options.memoryNotices, access: accessTables(definition) } }],
    };
  },
};
