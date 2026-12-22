// The background-jobs feature: what the platform's job registry (DeepSeek Harness's `dsh-jobs-local`) and the jobs
// family's tools do with an agent's background jobs: how many may run at once, whether a job that settles wakes its
// idle owner, and whether the agent may open persistent terminals. A job belongs to the agent that started it and
// ends with it; stopping an agent's turn kills its jobs when the turn-lifecycle feature's `cancelStopsJobs` says so.
// It changes the configuration of the platform's `jobs` row, the jobs family reads `jobCompletionWakes`, and its
// plugin (plugin.mjs) withholds the terminal tools from an agent without `terminals`.
import { TERMINAL_TOOLS } from "../../tools/terminals/family.mjs";
import { longCommandsOn } from "../long-commands/rules.mjs";
import { MAX_PARALLEL } from "../../runtime/tool-surface.mjs";
import { optionTable } from "../token-budget/agents.mjs";

/** The plugin's file URL, as the patch names it. */
export const PLUGIN = new URL("./plugin.mjs", import.meta.url).href;

/** The job limit DeepSeek Harness's registry takes for "no limit": its largest accepted value. */
export const UNLIMITED_JOBS = Number.MAX_SAFE_INTEGER;

/**
 * The registry's own limit. While the long-commands feature is on, every command is a job from its start, so those of
 * one step need places of their own beside the jobs left running, which that feature counts and refuses itself.
 * @param {Record<string, any>} options  this feature's
 * @param {import("../../definition/types.mjs").Definition} definition
 * @returns {number}
 */
export function registryLimit(options, definition) {
  if (options.maxJobsPerAgent === null) return UNLIMITED_JOBS;
  if (!longCommandsOn(definition.options)) return options.maxJobsPerAgent;
  const parallel = [definition.options, ...Object.values(definition.agentOptions ?? {})].map((all) => all["tool-call-parallelism"]?.maxParallelToolCalls).filter(Number.isInteger);
  return options.maxJobsPerAgent + (parallel.length ? Math.max(...parallel) : MAX_PARALLEL);
}

/** Why a terminal tool is withheld from an agent without terminals, as a note gives it. */
export const NO_TERMINALS = "the harness does not give it persistent terminals (terminals is off)";

export default {
  id: "background-jobs",
  title: "Background jobs",
  summary: "Commands an agent runs in the background: how many at once, whether one that finishes wakes the agent, and whether it may keep terminals open.",
  options: [
    {
      id: "jobCompletionWakes",
      kind: "toggle",
      label: "A finished job wakes its agent",
      help: "When a background job finishes while its agent is idle, the agent gets one message saying so, and a turn runs. Off, the agent reads it with job_output or at its next message.",
      presets: { littlewhale: true, deepseek: true, kilo: true, unsloth: false },
      from: { deepseek: "tool-jobs completionDelivery: wakeup", kilo: "a background task's end is injected into the session", unsloth: "none: no background jobs" },
    },
    {
      id: "maxJobsPerAgent",
      kind: "number",
      min: 1,
      max: 100,
      unlimited: true,
      label: "Jobs at once per agent",
      help: "How many background jobs one agent may have running at once; one more is refused with a sentence telling it to stop or wait for one.",
      presets: { littlewhale: 4, deepseek: 10, kilo: null, unsloth: 4 },
      from: { deepseek: "dsh-jobs-local maxConcurrentJobsPerOwner (10)", kilo: "no limit", unsloth: "none" },
    },
    {
      id: "terminals",
      kind: "toggle",
      perAgent: true,
      label: "Persistent terminals",
      help: "Whether the agent may use the terminal tools it is given (terminal_open and the others), which keep a shell open between calls.",
      presets: { littlewhale: false, deepseek: false, kilo: false, unsloth: false },
      from: { deepseek: "experimental tool-terminal, off in its bundles", kilo: "none: background_process only", unsloth: "none" },
    },
  ],
  behaviors: [
    { id: "start-returns-id", text: "A command run in the background returns its job's id at once, and job_output returns what it printed.", on: "scripted" },
    { id: "completion-wakes", text: "With jobCompletionWakes on, an idle agent whose job settles gets one message about it, and a turn runs.", on: "scripted" },
    { id: "completion-quiet", text: "With jobCompletionWakes off, a job that settles starts no turn.", on: "scripted" },
    { id: "limit-refused", text: "With maxJobsPerAgent jobs running, one more is refused with DeepSeek Harness's sentence.", on: "scripted" },
    { id: "child-jobs-end", text: "A subagent's background job is killed when the subagent ends.", on: "scripted" },
    { id: "stop-kills-jobs", text: "With turn-lifecycle's cancelStopsJobs on, stopping an agent kills its running jobs.", on: "scripted" },
    { id: "terminals-withheld", text: "Without terminals for an agent, its terminal tools are not offered, and a note says so.", on: "scripted" },
  ],
  /**
   * The platform job registry's limit, the plugin that withholds terminals, and notes for agents without them.
   * @param {{ definition: import("../../definition/types.mjs").Definition, options: Record<string, any>, optionsFor: (agent: object) => Record<string, any> }} input
   */
  compile({ definition, options, optionsFor }) {
    const notes = definition.agents.flatMap((agent) =>
      optionsFor(agent).terminals ? [] : agent.tools.filter((tool) => TERMINAL_TOOLS.includes(tool)).map((tool) => `The tool ${tool} is not offered to ${agent.name}: ${NO_TERMINALS}.`));
    return {
      patch: [{ id: "jobs", config: { maxConcurrentJobsPerOwner: registryLimit(options, definition) } }],
      root: notes.length ? [{ id: "littlewhale-background-jobs", name: PLUGIN, config: { table: optionTable({ definition, options, optionsFor }), tools: TERMINAL_TOOLS } }] : [],
      notes,
    };
  },
};
