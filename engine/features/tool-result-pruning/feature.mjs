// The tool-result-pruning feature: without a model call, old tool results are shrunk in an agent's history, cut to
// their head and tail (DeepSeek Harness) or cleared outright (Kilo Code), when compaction's pressure check calls it,
// after each compaction, or at the end of every turn. The rules are rules.mjs; plugin.mjs provides the
// `littlewhaleToolResultPruner` service compaction-triggers calls.
import { optionTable } from "../token-budget/agents.mjs";

/** The plugin's file URL, as the patch names it. */
export const PLUGIN = new URL("./plugin.mjs", import.meta.url).href;

const HEAD_TAIL = { option: "pruneToolResults", is: ["headTail"] };
const CLEAR_OLD = { option: "pruneToolResults", is: ["clearOld"] };

export default {
  id: "tool-result-pruning",
  title: "Tool result pruning",
  summary: "Shrinking old tool results in place, without a model call, before or after the context is compacted.",
  options: [
    {
      id: "pruneToolResults",
      kind: "select",
      perAgent: true,
      label: "Shrink old tool results",
      help: "How old tool results are made smaller when the context fills. The whole result stays in the session log.",
      choices: [
        { id: "off", label: "Off", help: "Tool results are never shrunk." },
        { id: "headTail", label: "Keep head and tail", help: "A result over the threshold keeps its first and last characters around a marker." },
        { id: "clearOld", label: "Clear old results", help: "Results older than the last two user turns, past the newest protected tokens, read [Old tool result content cleared]." },
      ],
      presets: { littlewhale: "clearOld", deepseek: "headTail", kilo: "clearOld", unsloth: "off" },
      from: { deepseek: "compaction-tool-result-pruner", kilo: "compaction.prune (SessionCompaction.prune)", unsloth: "none: results are capped when they enter" },
    },
    {
      id: "pruneWhen",
      kind: "select",
      perAgent: true,
      label: "When to shrink them",
      help: "Under pressure, before any turn is summarized or dropped, which may make that unnecessary; after each compaction; or also at the end of every turn. A request over the size limit is always pruned first.",
      choices: [
        { id: "underPressure", label: "Under pressure", help: "Once the context is over the threshold, before a compaction." },
        { id: "afterCompaction", label: "After compaction", help: "After each compaction, and on a request over the size limit." },
        { id: "everyTurn", label: "Every turn", help: "Also at the end of every turn, whether or not the context is full." },
      ],
      presets: { littlewhale: "underPressure", deepseek: "underPressure", kilo: "afterCompaction", unsloth: "underPressure" },
      from: { deepseek: "compaction-basic prunes before summarizing", kilo: "post-compaction and payload-limit prunes; normal with prune: true" },
      when: { option: "pruneToolResults", is: ["headTail", "clearOld"] },
    },
    {
      id: "pruneThresholdChars",
      kind: "number",
      min: 1,
      max: 10000000,
      perAgent: true,
      advanced: true,
      label: "Shrink results over (characters)",
      help: "A tool result longer than this keeps only its head and tail.",
      presets: { littlewhale: 4096, deepseek: 8192, kilo: 8192, unsloth: 8192 },
      from: { deepseek: "thresholdChars" },
      when: HEAD_TAIL,
    },
    {
      id: "pruneHeadChars",
      kind: "number",
      min: 0,
      max: 10000000,
      perAgent: true,
      advanced: true,
      label: "Characters kept at the start",
      help: "How much of the start of a shrunk result is kept.",
      presets: { littlewhale: 1500, deepseek: 4096, kilo: 4096, unsloth: 4096 },
      from: { deepseek: "headChars" },
      when: HEAD_TAIL,
    },
    {
      id: "pruneTailChars",
      kind: "number",
      min: 0,
      max: 10000000,
      perAgent: true,
      advanced: true,
      label: "Characters kept at the end",
      help: "How much of the end of a shrunk result is kept.",
      presets: { littlewhale: 500, deepseek: 1024, kilo: 1024, unsloth: 1024 },
      from: { deepseek: "tailChars" },
      when: HEAD_TAIL,
    },
    {
      id: "pruneProtectTokens",
      kind: "number",
      min: 0,
      max: 1000000,
      perAgent: true,
      advanced: true,
      label: "Newest tool output kept (tokens)",
      help: "The newest tool output, up to this many tokens, is never cleared. Kilo Code's 40,000 is more than a small model's whole window.",
      presets: { littlewhale: 4000, deepseek: 40000, kilo: 40000, unsloth: 40000 },
      from: { kilo: "PRUNE_PROTECT" },
      when: CLEAR_OLD,
    },
    {
      id: "pruneMinFreedTokens",
      kind: "number",
      min: 0,
      max: 1000000,
      perAgent: true,
      advanced: true,
      label: "Least worth clearing (tokens)",
      help: "Old results are cleared only when more than this many tokens would be freed.",
      presets: { littlewhale: 1000, deepseek: 20000, kilo: 20000, unsloth: 20000 },
      from: { kilo: "PRUNE_MINIMUM" },
      when: CLEAR_OLD,
    },
  ],
  behaviors: [
    { id: "head-tail", text: "headTail cuts a result over the threshold to its head, the marker, and its tail (10,000 characters at 8192/4096/1024 become 4096 + marker + 1024); a result under it is unchanged.", on: "scripted" },
    { id: "clear-old", text: "clearOld clears results older than the last two user turns past the newest pruneProtectTokens of tool output; they read [Old tool result content cleared].", on: "scripted" },
    { id: "clear-old-minimum", text: "clearOld changes nothing when no more than pruneMinFreedTokens would be freed.", on: "scripted" },
    { id: "protected-tools", text: "A result of a protected tool (skill, memory_read, read_context) is never cleared.", on: "scripted" },
    { id: "paired-replace", text: "Each pruned result is one compaction/prune followed by one tool/result replacing it, with the same call, so the call stays paired.", on: "scripted" },
    { id: "under-pressure", text: "underPressure prunes once the prompt is over the threshold, before any compaction, and not below it; a prune that brings the prompt under the threshold leaves the turns alone.", on: "scripted" },
    { id: "after-compaction", text: "afterCompaction prunes after each compaction, not before it.", on: "scripted" },
    { id: "every-turn", text: "everyTurn prunes when a turn ends, with no trigger.", on: "scripted" },
    { id: "payload", text: "A request over maxRequestBytes is pruned before it is compacted; a prune that frees nothing leaves it to the compaction.", on: "scripted" },
    { id: "original-kept", text: "The session log still holds the original result next to the pruned one.", on: "scripted" },
  ],
  compile({ definition, options, optionsFor }) {
    return { root: [{ id: "littlewhale-tool-result-pruning", name: PLUGIN, config: { table: optionTable({ definition, options, optionsFor }) } }] };
  },
};
