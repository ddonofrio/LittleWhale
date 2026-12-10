// The compaction-triggers feature: when an agent's context is compacted. Before every request over the threshold,
// on a provider's context-overflow error, on a model switch, on the `compact` command, after a request too large in
// bytes, and after a thought the window cut. The rules are rules.mjs; plugin.mjs applies them.
import { optionTable } from "../token-budget/agents.mjs";

/** The plugin's file URL, as the patch names it. */
export const PLUGIN = new URL("./plugin.mjs", import.meta.url).href;

export default {
  id: "compaction-triggers",
  title: "Compaction triggers",
  summary: "When an agent's context is compacted: over a threshold, after a provider overflow, on a model switch, or on request.",
  options: [
    {
      id: "autoCompact",
      kind: "toggle",
      perAgent: true,
      label: "Compact automatically",
      help: "Compact an agent's context when it fills. Off, only the compact command does, and a provider's overflow ends the turn.",
      presets: { littlewhale: true, deepseek: true, kilo: true, unsloth: true },
      from: { deepseek: "compaction-basic auto", kilo: "compaction.auto", unsloth: "context_overflow" },
    },
    {
      id: "thresholdPercent",
      kind: "slider",
      min: 10,
      max: 100,
      perAgent: true,
      label: "Compact above (% of the window)",
      help: "A request whose prompt is over this share of the window is compacted first. It is never above the window less the reply's share.",
      presets: { littlewhale: 85, deepseek: 75, kilo: 100, unsloth: 100 },
      from: { deepseek: "thresholdRatio 0.75", kilo: "usable = input limit − reserved", unsloth: "prompt_budget" },
      when: { option: "autoCompact", is: [true] },
    },
    {
      id: "overflowRetries",
      kind: "number",
      min: 0,
      max: 10,
      perAgent: true,
      advanced: true,
      label: "Re-sends after an overflow",
      help: "How many times a turn compacts and re-sends after the provider says the prompt did not fit. 0 ends the turn at the first overflow.",
      presets: { littlewhale: 2, deepseek: 1, kilo: 3, unsloth: 1 },
      from: { deepseek: "maxOverflowRetries", kilo: "MAX_COMPACTION_ATTEMPTS", unsloth: "one resend" },
      when: { option: "autoCompact", is: [true] },
    },
    {
      id: "maxRequestBytes",
      kind: "number",
      min: 1000,
      max: 100000000,
      unlimited: true,
      advanced: true,
      label: "Largest request (bytes)",
      help: "A request larger than this, serialized, is made smaller before it is sent. No limit for local servers.",
      presets: { littlewhale: null, deepseek: null, kilo: 1250000, unsloth: null },
      from: { kilo: "payload-limit prune at 1,250,000 bytes" },
      when: { option: "autoCompact", is: [true] },
    },
    {
      id: "recoverCutThought",
      kind: "toggle",
      perAgent: true,
      advanced: true,
      label: "Recover a thought the window cut",
      help: "When a reply ends because the prompt and the model's thinking filled the window, the next request is compacted and starts with a note that the thinking stopped.",
      presets: { littlewhale: true, deepseek: false, kilo: false, unsloth: true },
      from: { unsloth: "cut_thought" },
      when: { option: "autoCompact", is: [true] },
    },
  ],
  behaviors: [
    { id: "pressure-before-request", text: "With the prompt over the threshold before a step, a compaction is recorded before that step's request, in the same turn.", on: "scripted" },
    { id: "below-threshold-nothing", text: "Below the threshold no compaction event appears.", on: "scripted" },
    { id: "threshold-capped-by-budget", text: "The threshold is the window's share capped by the prompt budget: window 8192, reserve 2048, 100% → 6144.", on: "scripted" },
    { id: "mid-tool-loop", text: "The check also runs between the steps of a tool loop.", on: "scripted" },
    { id: "overflow-resends", text: "A provider error matching an overflow pattern before any output is one compaction, then the same step is re-sent with the current user message word for word.", on: "scripted" },
    { id: "overflow-after-output", text: "An overflow pattern after output has streamed is not treated as an overflow.", on: "scripted" },
    { id: "rate-limit-not-overflow", text: "An HTTP 429 or rate-limit text is never treated as an overflow.", on: "scripted" },
    { id: "overflow-retries-run-out", text: "After overflowRetries re-sends the turn ends with the error CONTEXT_OVERFLOW and the provider's message.", on: "scripted" },
    { id: "overflow-retries-zero", text: "With overflowRetries 0 the first overflow ends the turn, with no compaction.", on: "scripted" },
    { id: "auto-off", text: "With autoCompact off no compaction runs at any size; the compact command still runs one.", on: "scripted" },
    { id: "manual-below-threshold", text: "The compact command on a context below the threshold runs exactly one compaction.", on: "scripted" },
    { id: "request-bytes", text: "A serialized request over maxRequestBytes is made smaller before it is sent.", on: "scripted" },
    { id: "model-switch", text: "A switch to a model with a smaller window compacts before the first request to it.", on: "scripted" },
    { id: "cut-thought", text: "A reply cut by the window while thinking makes the next request compacted, with Unsloth Studio's note that the thinking stopped.", on: "scripted" },
    { id: "drop-strategies-recover", text: "A rolling or checkpoint agent recovers from a provider overflow too.", on: "scripted" },
  ],
  compile({ definition, options, optionsFor }) {
    return { root: [{ id: "littlewhale-compaction-triggers", name: PLUGIN, config: { table: optionTable({ definition, options, optionsFor }) } }] };
  },
};
