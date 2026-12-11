// The goals family: `create_goal`, `get_goal`, and `update_goal`, on DeepSeek Harness's own `tool-goal` plugin,
// mounted in the agent's preset over the goal service the platform keeps at the root. The goal-mode feature decides
// which agents hold goals (`goals`, which may differ per agent) and mounts the round driver; a tool of an agent
// without goals is left out with a note. The model may report a goal blocked only after DeepSeek Harness's three
// rounds.
import { goalsOf } from "../../features/goal-mode/feature.mjs";

/** The goal tools, by library id; `tool-goal` registers each under its id. */
export const GOAL_TOOLS = ["create_goal", "get_goal", "update_goal"];

/** The rounds before the model may report a goal blocked: DeepSeek Harness's `blockedAfterConsecutiveRounds` default. */
export const BLOCKED_AFTER_ROUNDS = 3;

/** Why a goal tool is withheld from an agent without goals, as a note gives it. */
export const NO_GOALS = "the harness does not let it hold goals (goals is off)";

export default {
  id: "goals",
  title: "Goals",
  tools: [
    {
      id: "create_goal", when: "the harness lets it hold goals (goal-mode goals)",
      classes: [
        { id: "valid", on: "scripted" },
        // Without goals for the agent, the tool is not offered and a note says why.
        { id: "unavailable", on: "scripted" },
        // A turn no human message started may not create a goal.
        { id: "boundary", on: "scripted" },
        { id: "live", on: "live" },
      ],
    },
    { id: "get_goal", when: "the harness lets it hold goals (goal-mode goals)", readOnly: true, classes: [{ id: "valid", on: "scripted" }, { id: "live", on: "live" }] },
    {
      id: "update_goal", when: "the harness lets it hold goals (goal-mode goals)",
      classes: [
        { id: "valid", on: "scripted" },
        { id: "invalid-arguments", on: "scripted" },
        // A revision that is no longer the goal's.
        { id: "failure", on: "scripted" },
        // A subagent may not complete its parent's goal.
        { id: "boundary", on: "scripted" },
        { id: "live", on: "live" },
      ],
    },
  ],
  /**
   * The row of one agent's preset that registers the goal tools, or notes when the agent holds no goals.
   * @param {{ definition: import("../../definition/types.mjs").Definition, agent: import("../../definition/types.mjs").Agent, tools: string[], options: Record<string, any> }} input
   */
  compile({ definition, agent, tools, options }) {
    if (!goalsOf(definition, agent, options)) return { notes: tools.map((id) => `The tool ${id} is not offered to ${agent.name}: ${NO_GOALS}.`) };
    return {
      preset: [{ id: "tool-goal", name: "@deepseek-ai/dsh-tool-goal", config: { blockedAfterConsecutiveRounds: BLOCKED_AFTER_ROUNDS } }],
      surface: Object.fromEntries(tools.map((id) => [id, { from: id }])),
    };
  },
};
