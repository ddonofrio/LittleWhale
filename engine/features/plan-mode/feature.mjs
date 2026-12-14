// The plan-mode feature: a session in plan mode explores and writes a plan, which it presents with exit_plan_mode
// (the planning family's tool) for the user to review. The client turns plan mode on and off with
// `node.command("plan-mode", …)`. `planModeEnforcement` chooses DeepSeek Harness's guidance alone (`advice`) or
// Kilo Code's limit to reading and writing plan files (`restrict`); `planReminder` chooses where the guidance
// goes; `planExitChoices` what the review offers; `planModeAtStart`, which is not implemented yet, would start an
// agent's sessions in plan mode. The rules are rules.mjs; plugin.mjs keeps the state and applies them at the root of
// a node.
import { toolDeclarations } from "../../definition/arguments.mjs";
import { presetIdOf } from "../provider-connections/agent-models.mjs";
import { optionTable } from "../token-budget/agents.mjs";
import { choicesOf, PLAN_FOLDER } from "./rules.mjs";

/** The plugin's file URL, as the patch names it. */
export const PLUGIN = new URL("./plugin.mjs", import.meta.url).href;

/**
 * Whether plan mode is offered to an agent: its `planMode`, else the harness's.
 * @param {import("../../definition/types.mjs").Definition} definition
 * @param {import("../../definition/types.mjs").Agent} agent
 * @param {Record<string, Record<string, unknown>>} options  every feature's options, as a family's compile gets them
 * @returns {boolean}
 */
export function planModeOf(definition, agent, options) {
  return Boolean({ planMode: false, ...options?.["plan-mode"], ...definition.agentOptions?.[agent.id]?.["plan-mode"] }.planMode);
}

/** What a definition that starts an agent's sessions in plan mode is refused with, until that is implemented. */
export const NOT_IMPLEMENTED = "planModeAtStart is not implemented yet: an agent's sessions cannot start in plan mode. Turn it off, and put a session in plan mode with the plan-mode command.";

export default {
  id: "plan-mode",
  title: "Plan mode",
  summary: "A session that explores and writes a plan, and presents it for the user to review before anything is changed.",
  options: [
    {
      id: "planMode",
      kind: "toggle",
      perAgent: true,
      label: "Plan mode",
      help: "Whether the client may put the agent's session in plan mode, and the agent is offered exit_plan_mode to present its plan. The review is a question to the user, so it needs a client that answers questions.",
      presets: { littlewhale: false, deepseek: true, kilo: true, unsloth: false },
      from: { deepseek: "dsh-plan-mode (/plan, exit_plan_mode)", kilo: "the plan agent and plan_exit", unsloth: "none" },
    },
    {
      id: "planModeAtStart",
      kind: "toggle",
      perAgent: true,
      label: "Start in plan mode",
      help: "Not implemented yet: a harness with it on is refused when it runs. Every session of the agent would start in plan mode, as Kilo Code's Plan agent does, without the client turning it on.",
      when: { option: "planMode", is: [true] },
      presets: { littlewhale: false, deepseek: false, kilo: false, unsloth: false },
      from: { deepseek: "none: plan mode is entered with /plan", kilo: "the plan agent, which always plans", unsloth: "none" },
    },
    {
      id: "planModeEnforcement",
      kind: "select",
      label: "In plan mode",
      help: "What plan mode does to the agent's tools. Advice keeps every tool and relies on the guidance, which small models often ignore.",
      choices: [
        { id: "advice", label: "Advise", help: "Every tool stays callable; the guidance asks the agent not to change anything." },
        { id: "restrict", label: "Restrict", help: "Only tools that read, and writes of plan files in .littlewhale/plans, run; other calls are refused with a reason." },
      ],
      when: { option: "planMode", is: [true] },
      presets: { littlewhale: "restrict", deepseek: "advice", kilo: "restrict", unsloth: "advice" },
      from: { deepseek: "plan mode guides, the sandbox enforces", kilo: "plan agent: edits only plan files, read-only bash", unsloth: "none" },
    },
    {
      id: "planReminder",
      kind: "select",
      label: "Plan guidance",
      help: "Where the agent reads the plan-mode guidance.",
      choices: [
        { id: "system-section", label: "System prompt", help: "DeepSeek Harness's guidance, in the system prompt while plan mode is on." },
        { id: "every-turn", label: "Every turn", help: "Kilo Code's plan prompt and plan-file reminder, at the start of every turn in plan mode." },
      ],
      when: { option: "planMode", is: [true] },
      presets: { littlewhale: "every-turn", deepseek: "system-section", kilo: "every-turn", unsloth: "system-section" },
      from: { deepseek: "plan:policy system prompt section", kilo: "NATIVE_PLAN_PROMPT and the Plan File reminder, every turn", unsloth: "none" },
    },
    {
      id: "planExitChoices",
      kind: "list",
      maxItems: 3,
      maxLength: 16,
      label: "Review answers",
      help: "What the plan review offers, in order: here (leave plan mode and implement in this session), new-session (hand the plan to a new session), refine (keep planning). Empty: the plan is approved as presented, with no review.",
      when: { option: "planMode", is: [true] },
      presets: { littlewhale: ["here", "refine"], deepseek: ["here", "refine"], kilo: ["new-session", "here", "refine"], unsloth: ["here", "refine"] },
      from: { deepseek: "Approve, Keep planning", kilo: "Start new session, Continue here, Keep refining", unsloth: "none" },
    },
  ],
  behaviors: [
    { id: "enter-command", text: "The plan-mode command turns plan mode on for a session; its next step carries DeepSeek Harness's notice that the user switched to plan mode.", on: "scripted" },
    { id: "system-section", text: "With planReminder system-section, a request in plan mode has DeepSeek Harness's plan guidance in its system prompt, and none after plan mode ends.", on: "scripted" },
    { id: "every-turn", text: "With planReminder every-turn, the first request of every turn in plan mode ends with Kilo Code's plan prompt, as a message the session log holds.", on: "scripted" },
    { id: "restrict-outside", text: "With restrict, a write outside the plan folder is refused with a reason naming the plan folder.", on: "scripted" },
    { id: "restrict-inside", text: "With restrict, a write inside the plan folder and a read anywhere run.", on: "scripted" },
    { id: "advice-allows", text: "With advice, a write in plan mode runs.", on: "scripted" },
    { id: "heading-required", text: "exit_plan_mode with a plan that does not start with a # heading fails with a reason, and no review is asked.", on: "scripted" },
    { id: "not-in-plan-mode", text: "exit_plan_mode outside plan mode fails with a reason.", on: "scripted" },
    { id: "exit-ends-turn", text: "exit_plan_mode saves the plan in .littlewhale/plans, asks the client one question with the configured answers, and ends the turn: no further request in it.", on: "scripted" },
    { id: "answer-here", text: "Answered here, plan mode ends and the next turn starts with Kilo Code's \"Implement the plan above.\"", on: "scripted" },
    { id: "answer-new-session", text: "Answered new-session, the client receives a plan-handover event naming the plan file, and the session stays in plan mode.", on: "scripted" },
    { id: "answer-refine", text: "Answered refine, plan mode stays on and the next turn starts with Kilo Code's request to keep refining.", on: "scripted" },
    { id: "answer-own-words", text: "Answered with the user's own words, plan mode stays on and the next turn starts with those words.", on: "scripted" },
    { id: "dismissed", text: "A dismissed review ends the turn, and plan mode stays on.", on: "scripted" },
    { id: "no-reviewer", text: "When nobody can answer the review, exit_plan_mode fails with DeepSeek Harness's sentence, and plan mode stays on.", on: "scripted" },
    { id: "survives-resume", text: "A session continued in a new node is still in plan mode.", on: "scripted" },
  ],
  /**
   * The root row that keeps each session's plan mode and applies the options, when some agent has plan mode.
   * @param {{ definition: import("../../definition/types.mjs").Definition, options: Record<string, unknown>, optionsFor: (agent: object) => Record<string, unknown>, paths: { environment: string }, families?: object[], declarations: (agent: object) => Record<string, object> }} input
   */
  compile({ definition, options, optionsFor, paths, families = [], declarations }) {
    if (definition.agents.some((agent) => optionsFor(agent).planMode && optionsFor(agent).planModeAtStart)) throw new Error(NOT_IMPLEMENTED);
    if (!definition.agents.some((agent) => optionsFor(agent).planMode)) return {};
    const table = optionTable({ definition, options, optionsFor });
    return {
      root: [
        {
          id: "littlewhale-plan-mode",
          name: PLUGIN,
          config: {
            folder: paths.environment,
            planFolder: PLAN_FOLDER,
            enforcement: options.planModeEnforcement,
            reminder: options.planReminder,
            choices: choicesOf(options.planExitChoices),
            table,
            tools: toolDeclarations(families),
            // Each agent's tools' declarations by preset, its feature-registered tools' (an alias's) included.
            agents: Object.fromEntries(definition.agents.map((agent) => [presetIdOf(agent.id), declarations(agent)])),
          },
        },
      ],
    };
  },
};
