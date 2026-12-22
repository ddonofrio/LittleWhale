// The task-chronometer feature: an agent on a task is told, every so many minutes, how long it has been on it. The
// rule is rules.mjs; plugin.mjs adds the sentence after a tool call. Which task an agent is on is the smart-planner
// feature's to say, so an agent without a planner is told nothing.
import { placementOf } from "../nudges/notices.mjs";
import { plannerOf } from "../smart-planner/feature.mjs";
import { optionTable } from "../token-budget/agents.mjs";

/** The plugin's file URL, as the patch names it. */
export const PLUGIN = new URL("./plugin.mjs", import.meta.url).href;

/** Told to the user when an agent has the chronometer and no planner to give it a task. */
export const noPlannerNote = (name) => `The Task Chronometer tells ${name} nothing: without a Smart Planner it has no current task.`;

const same = (value) => ({ littlewhale: value, deepseek: value, kilo: value, unsloth: value });

export default {
  id: "task-chronometer",
  title: "Task Chronometer",
  summary: "An agent is told, every so many minutes, how long it has been working on its current task.",
  options: [
    {
      id: "taskChronometer",
      kind: "toggle",
      perAgent: true,
      label: "Task Chronometer",
      help: "Whether the agent is told, after a tool call, how long it has been on its current task. Each agent and each task has a time of its own, which starts again with the next task. It is told nothing else and asked for nothing. The agent needs a Smart Planner, which gives it its tasks.",
      presets: same(false),
    },
    {
      id: "chronometerMinutes",
      kind: "number",
      min: 1,
      max: 1440,
      label: "Every (minutes)",
      help: "How often it is told. A tool call that lasts longer than this is followed by one sentence, with the whole time.",
      when: { option: "taskChronometer", is: [true] },
      presets: same(5),
    },
  ],
  behaviors: [
    { id: "told-after-a-call", text: "After the first tool call past each interval, the result ends with the minutes the agent has been on its current task.", on: "scripted" },
    { id: "once-per-step", text: "Of several calls of one step, one result carries the sentence.", on: "scripted" },
    { id: "own-time-per-task", text: "A new current task starts a time of its own.", on: "scripted" },
    { id: "own-time-per-agent", text: "A subagent's time is its own, and its parent's runs on.", on: "scripted" },
    { id: "silent-without-task", text: "An agent with no current task is told nothing, and a node whose agent has no planner says so when it opens.", on: "scripted" },
    { id: "user-message-placement", text: "Under nudges.noticePlacement user-message the sentence is a message of its own.", on: "scripted" },
  ],
  /**
   * The plugin's root row when some agent has the chronometer, and a note for each that has it without a planner.
   * @param {{ definition: import("../../definition/types.mjs").Definition, options: Record<string, any>, optionsFor: (agent: object) => Record<string, any> }} input
   */
  compile({ definition, options, optionsFor }) {
    const agents = definition.agents.filter((agent) => optionsFor(agent).taskChronometer);
    if (!agents.length) return {};
    return {
      root: [{ id: "littlewhale-task-chronometer", name: PLUGIN, config: { table: optionTable({ definition, options, optionsFor }), placement: placementOf(definition) } }],
      notes: agents.filter((agent) => !plannerOf(definition, agent, definition.options ?? {})).map((agent) => noPlannerNote(agent.name)),
    };
  },
};
