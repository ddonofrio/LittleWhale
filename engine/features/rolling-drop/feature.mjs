// The rolling-drop feature: when an agent compacts by dropping turns, its oldest whole turns go first, tool calls
// with their results, until the prompt is under the trim target. The rules are rules.mjs; plugin.mjs provides the
// `littlewhaleRollingDrop` service the compaction-strategy feature runs; transforms.mjs puts the placeholder between
// two user messages a drop left touching.
import { optionTable } from "../token-budget/agents.mjs";
import { placeholderTransform } from "./transforms.mjs";

/** The plugin's file URL, as the patch names it. */
export const PLUGIN = new URL("./plugin.mjs", import.meta.url).href;

export default {
  id: "rolling-drop",
  title: "Rolling drop",
  summary: "Dropping an agent's oldest whole turns, tool calls with their results, until its prompt fits.",
  options: [
    {
      id: "headroomPercent",
      kind: "slider",
      min: 0,
      max: 90,
      perAgent: true,
      advanced: true,
      label: "Headroom after a drop (%)",
      help: "A drop goes this far below the threshold, so the cut stays put for several turns and a local server's prompt cache stays warm.",
      presets: { littlewhale: 25, deepseek: 0, kilo: 0, unsloth: 25 },
      from: { unsloth: "fit_rolling_context headroom 0.25" },
    },
    {
      id: "dropNotice",
      kind: "toggle",
      perAgent: true,
      label: "Say what was dropped",
      help: "Where turns were dropped, the model reads how many, and how to search them when the conversation archive can. Off leaves no text.",
      presets: { littlewhale: true, deepseek: false, kilo: false, unsloth: false },
    },
  ],
  behaviors: [
    { id: "oldest-first", text: "Over the threshold the oldest unprotected turn goes first; node 0, the newest user message, and the last group stay.", on: "scripted" },
    { id: "pairs-together", text: "A tool call and its result are dropped together or kept together.", on: "scripted" },
    { id: "under-trim-target", text: "After a drop the prompt is under the trim target, headroom included, and the next request of about the same size drops nothing.", on: "scripted" },
    { id: "placeholder-between-users", text: "Two user messages a drop left touching have the placeholder assistant text between them in the request.", on: "scripted" },
    { id: "priced-drop", text: "A drop is priced by a compaction/prune event right before its marker, outside any compaction/start … compaction/end bracket, which DeepSeek Harness reserves for summaries.", on: "scripted" },
    { id: "drop-notice", text: "With dropNotice on, the marker says how many turns were dropped; off, it holds no text.", on: "scripted" },
    { id: "nothing-to-drop", text: "With nothing left to drop and the prompt still over the budget, the compaction reports that nothing could be dropped.", on: "scripted" },
  ],
  compile({ definition, options, optionsFor }) {
    return {
      root: [{ id: "littlewhale-rolling-drop", name: PLUGIN, config: { table: optionTable({ definition, options, optionsFor }) } }],
      gateway: [placeholderTransform],
    };
  },
};
