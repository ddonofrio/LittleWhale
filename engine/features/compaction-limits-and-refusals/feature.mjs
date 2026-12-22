// The compaction-limits-and-refusals feature: how many compactions a turn may run, what a prompt that still cannot
// fit does, and refusing a tool call that would leave the reply no room. The rules are rules.mjs; plugin.mjs
// provides the `littlewhaleCompactionLimits` service the compaction-triggers feature asks.
import { optionTable } from "../token-budget/agents.mjs";
import { CANNOT_FIT } from "./rules.mjs";

/** The plugin's file URL, as the patch names it. */
export const PLUGIN = new URL("./plugin.mjs", import.meta.url).href;

export default {
  id: "compaction-limits-and-refusals",
  title: "Compaction limits and refusals",
  summary: "How many compactions a turn may run, and what happens when the context still cannot fit.",
  options: [
    {
      id: "compactionAttempts",
      kind: "number",
      min: 1,
      max: 10,
      unlimited: true,
      perAgent: true,
      advanced: true,
      label: "Compactions a turn",
      help: "The most compactions one turn may run, all triggers counted. No limit compacts whenever the context needs it, for a turn of any length.",
      presets: { littlewhale: 3, deepseek: 2, kilo: 3, unsloth: 1 },
      from: { deepseek: "compactionRetries + 1", kilo: "MAX_COMPACTION_ATTEMPTS", unsloth: "one fit a request" },
    },
    {
      id: "whenContextCannotFit",
      kind: "select",
      perAgent: true,
      label: "When the context cannot fit",
      help: "What happens when nothing more can be compacted and the prompt is still over the budget.",
      choices: [
        { id: CANNOT_FIT[0], label: "Send anyway", help: "Send it; the provider's overflow is then handled as one (DeepSeek Harness)." },
        { id: CANNOT_FIT[1], label: "Stop with an error", help: "End the turn with Kilo Code's error." },
        { id: CANNOT_FIT[2], label: "Stop with advice", help: "End the turn saying what fills the prompt and what to shrink (Unsloth Studio)." },
      ],
      presets: { littlewhale: "refuseWithAdvice", deepseek: "sendAnyway", kilo: "stopWithError", unsloth: "refuseWithAdvice" },
      from: { deepseek: "warn and send", kilo: "Compaction exhausted", unsloth: "describe_oversize" },
    },
    {
      id: "refuseToolCallsWithoutRoom",
      kind: "toggle",
      perAgent: true,
      advanced: true,
      label: "Refuse tool calls without room",
      help: "Do not run a tool call whose next request would leave the reply less than a sixteenth of the window, and say what to ask for instead.",
      presets: { littlewhale: true, deepseek: false, kilo: false, unsloth: true },
      from: { unsloth: "describe_unservable_tool_call" },
    },
  ],
  behaviors: [
    { id: "attempts-cap", text: "A turn that would need more compactions than compactionAttempts runs no more of them.", on: "scripted" },
    { id: "no-attempts-cap", text: "With no limit a turn compacts as often as it needs to; a prompt that repeated compactions leave no smaller is decided by whenContextCannotFit.", on: "scripted" },
    { id: "refuse-with-advice", text: "refuseWithAdvice ends the turn with Unsloth Studio's advice naming what fills the prompt.", on: "scripted" },
    { id: "stop-with-error", text: "stopWithError ends the turn with Kilo Code's 'Compaction exhausted' error.", on: "scripted" },
    { id: "send-anyway", text: "sendAnyway sends the request and records a warning.", on: "scripted" },
    { id: "tool-refused", text: "A tool call whose next request would leave less than a sixteenth of the window plus 128 tokens does not run, and its result says nothing was written.", on: "scripted" },
    { id: "rescue", text: "A prompt that was over the whole window and, compacted, leaves the reply its floor is sent, not refused.", on: "scripted" },
  ],
  compile({ definition, options, optionsFor }) {
    return { root: [{ id: "littlewhale-compaction-limits-and-refusals", name: PLUGIN, config: { table: optionTable({ definition, options, optionsFor }) } }] };
  },
};
