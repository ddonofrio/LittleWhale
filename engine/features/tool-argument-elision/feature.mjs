// The tool-argument-elision feature: once an agent's context fills, the large arguments of tool calls that already
// got their answer are sent as short receipts, so a large write does not sit in the context twice, in its arguments
// and in its file. The session log keeps them whole. The rules are rules.mjs; plugin.mjs provides the
// `littlewhaleArgumentElision` service compaction-triggers calls; transforms.mjs puts the receipts in each request.
import { optionTable } from "../token-budget/agents.mjs";
import { receiptsTransform } from "./transforms.mjs";

/** The plugin's file URL, as the patch names it. */
export const PLUGIN = new URL("./plugin.mjs", import.meta.url).href;

export default {
  id: "tool-argument-elision",
  title: "Tool argument receipts",
  summary: "Short receipts in place of the large arguments of tool calls that already ran, once the context fills.",
  options: [
    {
      id: "elideToolArguments",
      kind: "toggle",
      perAgent: true,
      label: "Shorten arguments of calls that ran",
      help: "Once the context is over the threshold, the large arguments of tool calls that already got their answer (a whole file written, say) are sent as a receipt naming their size and where they went. A later call that copies a receipt is refused.",
      presets: { littlewhale: true, deepseek: false, kilo: false, unsloth: true },
      from: { unsloth: "compact_completed_tool_arguments" },
    },
  ],
  behaviors: [
    { id: "write-receipt", text: "A completed write's 5000-character content is sent as <5000 chars of arguments you sent, already written to <path>; …>, and the session log still has the whole arguments.", on: "scripted" },
    { id: "refused-receipt", text: "A call whose answer says it was refused gets the refused receipt, which elides leaves from 110 characters.", on: "scripted" },
    { id: "paths-and-small-kept", text: "Path arguments are never elided, and a call whose arguments total under 1024 characters is left whole.", on: "scripted" },
    { id: "byte-stable", text: "The receipt of a call is the same in every later request.", on: "scripted" },
    { id: "receipt-refused", text: "A new call with a receipt as an argument returns an error result and does not run.", on: "scripted" },
    { id: "under-pressure", text: "Receipts start once the prompt is over the threshold, before any compaction; below it the arguments are sent whole.", on: "scripted" },
  ],
  compile({ definition, options, optionsFor }) {
    return {
      root: [{ id: "littlewhale-tool-argument-elision", name: PLUGIN, config: { table: optionTable({ definition, options, optionsFor }) } }],
      gateway: [receiptsTransform],
    };
  },
};
