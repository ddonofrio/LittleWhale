// The tool-call-parallelism feature: how the tool calls of one step run. Calls whose tool declares itself safe to
// run beside others (reads and searches) overlap, up to a limit per agent; every other call runs alone; results
// always reach the model in the order it wrote the calls. That scheduling is DeepSeek Harness's; this feature sets
// each agent's limit on its tool executor (runtime/tool-surface.mjs) and, with `oneCallPerStep`, runs only the
// first call of a step (rule.mjs, plugin.mjs).
import { presetIdOf } from "../provider-connections/agent-models.mjs";

/** The plugin's file URL, as the patch names it. */
export const PLUGIN = new URL("./plugin.mjs", import.meta.url).href;

export default {
  id: "tool-call-parallelism",
  title: "Parallel tool calls",
  summary: "How many of a step's tool calls run at once, and whether only the first runs.",
  options: [
    {
      id: "maxParallelToolCalls",
      kind: "number",
      min: 1,
      max: 64,
      perAgent: true,
      label: "Calls at once",
      help: "How many of one step's tool calls may run at the same time. Only calls that are safe side by side, such as reads and searches, overlap; edits and commands always run alone, and results reach the model in the order it wrote the calls. 1 runs every call in turn.",
      presets: { littlewhale: 4, deepseek: 10, kilo: 64, unsloth: 1 },
      from: { deepseek: "agent-loop maxParallelToolCalls (10)", kilo: "every call of a step runs at once (the AI SDK)", unsloth: "calls run one after another" },
    },
    {
      id: "oneCallPerStep",
      kind: "toggle",
      perAgent: true,
      label: "One call per step",
      help: "Run only the first tool call of each step. The others are not run, and the model is told so and may call them again. For very small models that write many calls at once and lose track of them.",
      presets: { littlewhale: false, deepseek: false, kilo: false, unsloth: false },
      from: { deepseek: "none", kilo: "none", unsloth: "disable_parallel_tool_use (off by default)" },
    },
  ],
  behaviors: [
    { id: "safe-calls-overlap", text: "Two calls safe side by side overlap when the limit allows two, and run one after the other at one.", on: "scripted" },
    { id: "exclusive-runs-alone", text: "A call that is not safe side by side, such as a write, never overlaps another call, whatever the limit.", on: "scripted" },
    { id: "results-in-call-order", text: "Results reach the model in the order it wrote the calls, even when a later call finishes first.", on: "scripted" },
    { id: "first-call-only", text: "With one call per step, only the first call of a step runs; the others get a note, and the next request holds every call paired with a result.", on: "scripted" },
  ],
  /**
   * Each agent's limit, on its tool executor, and the root plugin with the agents that run one call a step.
   * @param {{ definition: object, optionsFor: (agent: object) => { maxParallelToolCalls: number, oneCallPerStep: boolean } }} input
   */
  compile({ definition, optionsFor }) {
    const oneCallPerStep = Object.fromEntries(definition.agents.filter((agent) => optionsFor(agent).oneCallPerStep).map((agent) => [presetIdOf(agent.id), true]));
    return {
      executor: (agent) => ({ maxParallel: optionsFor(agent).maxParallelToolCalls }),
      root: Object.keys(oneCallPerStep).length ? [{ id: "littlewhale-tool-call-parallelism", name: PLUGIN, config: { oneCallPerStep } }] : [],
    };
  },
};
