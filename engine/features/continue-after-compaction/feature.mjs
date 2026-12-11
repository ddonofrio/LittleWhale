// The continue-after-compaction feature: after an automatic compaction that left the conversation ending with the
// summary, the next request ends with a message telling the model to continue. The rules are rules.mjs; plugin.mjs
// applies them.
import { optionTable } from "../token-budget/agents.mjs";

/** The plugin's file URL, as the patch names it. */
export const PLUGIN = new URL("./plugin.mjs", import.meta.url).href;

export default {
  id: "continue-after-compaction",
  title: "Continue after compaction",
  summary: "Telling the model to continue after a compaction left the conversation ending with the summary.",
  options: [
    {
      id: "continueAfterCompaction",
      kind: "toggle",
      perAgent: true,
      label: "Continue after compaction",
      help: "After an automatic compaction mid-task, the model is told to continue, so it does not answer the summary instead.",
      presets: { littlewhale: true, deepseek: false, kilo: true, unsloth: false },
      from: { kilo: "compaction_continue" },
    },
  ],
  behaviors: [
    { id: "continue-message", text: "After a compaction whose request would end with the summary, the request ends with the continue message.", on: "scripted" },
    { id: "no-continue", text: "Off, after an overflow's re-send, or when a user message enters with the step, there is no continue message.", on: "scripted" },
    { id: "harness-sourced", text: "The continue message is a harness notice in the session log.", on: "scripted" },
  ],
  compile({ definition, options, optionsFor }) {
    return { root: [{ id: "littlewhale-continue-after-compaction", name: PLUGIN, config: { table: optionTable({ definition, options, optionsFor }) } }] };
  },
};
