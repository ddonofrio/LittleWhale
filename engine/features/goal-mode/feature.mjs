// The goal-mode feature: one persisted goal per session, which the engine keeps working toward in automatic rounds
// while the agent is idle, until the goal is complete, blocked, paused, or out of rounds. DeepSeek Harness's goal
// service holds the goal and its round driver starts the rounds; this feature mounts the driver, sets the round cap,
// and adds what LittleWhale and Kilo Code do around it (plugin.mjs): a delay before each round, a pause after rounds
// without progress, a wait that suspends the goal, no questions while it runs, and the client's `goal` command. The
// model's tools are the goals family's. The rules are rules.mjs.
import { optionTable } from "../token-budget/agents.mjs";

/** The plugin's file URL, as the patch names it. */
export const PLUGIN = new URL("./plugin.mjs", import.meta.url).href;

/** The round cap DeepSeek Harness's goal service takes for "no limit": its largest accepted value. */
export const UNLIMITED_ROUNDS = Number.MAX_SAFE_INTEGER;

/**
 * Whether goals are offered to an agent: its `goals`, else the harness's.
 * @param {import("../../definition/types.mjs").Definition} definition
 * @param {import("../../definition/types.mjs").Agent} agent
 * @param {Record<string, Record<string, unknown>>} options  every feature's options, as a family's compile gets them
 * @returns {boolean}
 */
export function goalsOf(definition, agent, options) {
  return Boolean({ goals: false, ...options?.["goal-mode"], ...definition.agentOptions?.[agent.id]?.["goal-mode"] }.goals);
}

const WHEN_GOALS = { option: "goals", is: [true] };

export default {
  id: "goal-mode",
  title: "Goals",
  summary: "One goal per session that the agent keeps working toward in automatic rounds until it is done, blocked, or paused.",
  options: [
    {
      id: "goals",
      kind: "toggle",
      perAgent: true,
      label: "Goals",
      help: "Whether the agent may hold a goal: the client's goal command works for its session and it is offered the goal tools. Autonomous rounds with a small model can spend many tokens drifting.",
      presets: { littlewhale: false, deepseek: true, kilo: true, unsloth: false },
      from: { deepseek: "dsh-goal, goal-round-driver, tool-goal, /goal", kilo: "/goal, goal and goal_report tools", unsloth: "none" },
    },
    {
      id: "goalMaxRounds",
      kind: "number",
      min: 1,
      max: 10_000,
      unlimited: true,
      label: "Rounds per goal",
      help: "How many automatic rounds a goal may start. At the cap the goal is blocked with the reason round-limit.",
      when: WHEN_GOALS,
      presets: { littlewhale: 20, deepseek: 256, kilo: null, unsloth: 20 },
      from: { deepseek: "dsh-goal defaultMaxGoalRounds (256)", kilo: "no round cap", unsloth: "none" },
    },
    {
      id: "goalStallRounds",
      kind: "number",
      min: 1,
      max: 20,
      unlimited: true,
      advanced: true,
      label: "Rounds without progress",
      help: "After this many rounds in a row in which no tool call succeeded (the goal tools aside), the goal is paused for the user to review. No limit never pauses for it.",
      when: WHEN_GOALS,
      presets: { littlewhale: 2, deepseek: null, kilo: 1, unsloth: null },
      from: { deepseek: "none: only the model reports blocked (after 3 rounds)", kilo: "paused when a turn has no successful tool action", unsloth: "none" },
    },
    {
      id: "goalRoundDelaySeconds",
      kind: "number",
      min: 0,
      max: 600,
      advanced: true,
      label: "Pause between rounds (seconds)",
      help: "How long the engine waits before each automatic round starts.",
      when: WHEN_GOALS,
      presets: { littlewhale: 5, deepseek: 0, kilo: 5, unsloth: 0 },
      from: { deepseek: "rounds start as soon as the agent is idle", kilo: "5 seconds between goal turns", unsloth: "none" },
    },
    {
      id: "goalWaits",
      kind: "toggle",
      label: "Waits suspend the goal",
      help: "A round that only schedules a wakeup for its session or starts a background job suspends the goal until that wakes the agent, instead of starting the next round at once.",
      when: WHEN_GOALS,
      presets: { littlewhale: true, deepseek: false, kilo: true, unsloth: false },
      from: { deepseek: "none", kilo: "a wakeup, cron task, or background process wait suspends the goal (waiting)", unsloth: "none" },
    },
  ],
  behaviors: [
    { id: "create-needs-human", text: "create_goal in a turn no human message started fails with DeepSeek Harness's authority error.", on: "scripted" },
    { id: "command-creates", text: "The goal command's create action makes an active goal and returns DeepSeek Harness's goal text.", on: "scripted" },
    { id: "round-starts", text: "With the agent idle, a round starts whose message names the objective and the round out of the cap.", on: "scripted" },
    { id: "round-delay", text: "A round starts only after goalRoundDelaySeconds.", on: "scripted" },
    { id: "child-report-refused", text: "A subagent's update_goal complete fails, and the goal stays active.", on: "scripted" },
    { id: "complete-stops", text: "update_goal complete in a round marks the goal complete, and no further round starts.", on: "scripted" },
    { id: "stall-pauses", text: "After goalStallRounds rounds without a successful tool call, the goal is paused with Kilo Code's reason, and no further round starts.", on: "scripted" },
    { id: "max-rounds", text: "At goalMaxRounds no round starts, and the goal is blocked with the reason round-limit.", on: "scripted" },
    { id: "wait-suspends", text: "With goalWaits on, a round that only starts a background job suspends the goal; when the job's end wakes the agent, the next round starts.", on: "scripted" },
    { id: "questions-blocked", text: "While a goal is active, ask_user_question is refused with Kilo Code's reason.", on: "scripted" },
    { id: "resume-disarmed", text: "In a continued session, an active goal starts no round until the client resumes it with the goal command.", on: "scripted" },
    { id: "human-during-round", text: "A message the user sends during a round is taken up, and the goal stays active afterwards.", on: "scripted" },
  ],
  /**
   * The round driver and the feature's plugin at the root, and the goal service's round cap, when some agent has goals.
   * @param {{ definition: import("../../definition/types.mjs").Definition, options: Record<string, any>, optionsFor: (agent: object) => Record<string, any> }} input
   */
  compile({ definition, options, optionsFor }) {
    if (!definition.agents.some((agent) => optionsFor(agent).goals)) return {};
    return {
      patch: [{ id: "goal", config: { defaultMaxGoalRounds: options.goalMaxRounds ?? UNLIMITED_ROUNDS } }],
      root: [
        { id: "lw-goal-round-driver", name: "@deepseek-ai/dsh-goal-round-driver" },
        {
          id: "littlewhale-goal-mode",
          name: PLUGIN,
          config: { table: optionTable({ definition, options, optionsFor }), stallRounds: options.goalStallRounds ?? null, delaySeconds: options.goalRoundDelaySeconds ?? 0, waits: Boolean(options.goalWaits) },
        },
      ],
    };
  },
};
