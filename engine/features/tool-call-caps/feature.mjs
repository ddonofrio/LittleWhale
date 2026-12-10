// The tool-call-caps feature: how many times a tool may run in one turn, what a call past its cap gets, and how
// many steps in a row may have all their calls refused before the model is made to answer. The rule is rule.mjs;
// plugin.mjs applies it in the runtime, and the final pass it forces is step-limit's.
import { UNSLOTH_CAPS } from "./rule.mjs";

/** The plugin's file URL, as the patch names it. */
export const PLUGIN = new URL("./plugin.mjs", import.meta.url).href;

/** A copy of Unsloth Studio's caps, as a preset value. */
const unslothCaps = () => UNSLOTH_CAPS.map((cap) => ({ ...cap, tools: [...cap.tools] }));

export default {
  id: "tool-call-caps",
  title: "Tool call caps",
  summary: "How many times a tool may run in one turn, and how many steps of refused calls end in an answer.",
  options: [
    {
      id: "toolCaps",
      kind: "rules",
      label: "Caps per tool",
      help: "Each cap names tools (with * as a wildcard) that share one count, how many calls of them run in a turn, and what happens to a call past it: a notice the model reads, or the notice and then the model is made to answer. The counts start again with each turn.",
      fields: [
        { id: "tools", kind: "list", label: "Tools" },
        { id: "max", kind: "number", min: 1, max: 1000, label: "Calls per turn" },
        {
          id: "then",
          kind: "select",
          label: "Past the cap",
          choices: [
            { id: "notice", label: "Notice", help: "The call is not run; its result says why." },
            { id: "final-answer", label: "Final answer", help: "The call is not run, and the next request is the final pass." },
          ],
        },
      ],
      presets: { littlewhale: unslothCaps(), deepseek: [], kilo: [], unsloth: unslothCaps() },
      from: { deepseek: "none", kilo: "none", unsloth: "render_html once per response; RAG_MAX_SEARCHES_PER_TURN = 3" },
    },
    {
      id: "maxFruitlessSteps",
      kind: "number",
      min: 1,
      max: 100,
      unlimited: true,
      advanced: true,
      label: "Refused steps before an answer",
      help: "How many steps in a row may call tools and have every call refused before the model is made to answer without tools. No limit lets a model whose calls keep being refused go on until the step limit.",
      presets: { littlewhale: 2, deepseek: null, kilo: null, unsloth: 2 },
      from: { deepseek: "none", kilo: "none", unsloth: "_MAX_FRUITLESS_TURNS = 2 (provider loop)" },
    },
  ],
  behaviors: [
    { id: "past-cap-not-run", text: "A call past its tool's cap in one turn is not run, and its result is the cap's notice.", on: "scripted" },
    { id: "reset-each-turn", text: "The counts of the caps start again with each turn.", on: "scripted" },
    { id: "final-answer-forces-final-pass", text: "A call past a cap that ends in a final answer is not run, and the next request is step-limit's final pass.", on: "scripted" },
    { id: "shared-cap", text: "Calls to any tool a cap names count against that cap's one count.", on: "scripted" },
    { id: "fruitless-forces-final-pass", text: "After maxFruitlessSteps steps in a row whose calls were all refused, the last result gets the budget notice and the next request is the final pass.", on: "scripted" },
  ],
  /**
   * The root row that applies the caps to every agent.
   * @param {{ options: { toolCaps: object[], maxFruitlessSteps: number | null } }} input
   */
  compile({ options }) {
    return { root: [{ id: "littlewhale-tool-call-caps", name: PLUGIN, config: { toolCaps: options.toolCaps, maxFruitlessSteps: options.maxFruitlessSteps } }] };
  },
};
