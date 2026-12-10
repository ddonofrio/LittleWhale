// The instruction-pins feature: the user's most recent standing instructions survive a compaction. A drop does not
// remove them and middle-out does not clip them; a summary quotes those inside its span word for word. The rules are
// rules.mjs; plugin.mjs provides the `littlewhalePins` service the compaction features read.
import { optionTable } from "../token-budget/agents.mjs";

/** The plugin's file URL, as the patch names it. */
export const PLUGIN = new URL("./plugin.mjs", import.meta.url).href;

export default {
  id: "instruction-pins",
  title: "Instruction pins",
  summary: "Keeping the user's most recent standing instructions in plain view when the context is compacted.",
  options: [
    {
      id: "pinnedInstructions",
      kind: "number",
      min: 0,
      max: 16,
      perAgent: true,
      label: "Instructions kept through compaction",
      help: "How many of the user's most recent instructions (messages of 80 characters or more, or with an image or file, and not 'continue' or 'ok') survive a compaction word for word, within 1024 tokens or a tenth of the budget. 0 keeps none. A checkpoint carries instructions forward on its own.",
      presets: { littlewhale: 2, deepseek: 0, kilo: 0, unsloth: 0 },
      from: { unsloth: "ROLLING_INSTRUCTION_PIN_GROUPS" },
    },
  ],
  behaviors: [
    { id: "survives-rolling-drop", text: "A pinned instruction survives a rolling drop that removes older and newer turns; with two pins the two latest substantive earlier messages stay and older ones go.", on: "scripted" },
    { id: "never-clipped", text: "Middle-out neither drops nor clips a pinned instruction.", on: "scripted" },
    { id: "kept-in-summary", text: "Under summary, a pinned instruction inside the summarized span follows the summary word for word under ## Instructions kept word for word, and a later summary that merges it keeps them.", on: "scripted" },
    { id: "continuations-never-pinned", text: "A continuation such as 'please continue' is never pinned, however long its punctuation.", on: "scripted" },
    { id: "oversized-skipped", text: "An instruction larger than the pins' ceiling is skipped whole and the next one that fits is pinned.", on: "scripted" },
    { id: "zero-off", text: "With pinnedInstructions 0 nothing is pinned anywhere.", on: "scripted" },
  ],
  compile({ definition, options, optionsFor }) {
    return { root: [{ id: "littlewhale-instruction-pins", name: PLUGIN, config: { table: optionTable({ definition, options, optionsFor }) } }] };
  },
};
