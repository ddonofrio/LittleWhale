// The verbatim-tail feature: what recent context a summary keeps word for word, by tokens and user turns, and where
// that tail may start. The rules are rules.mjs; plugin.mjs provides them to the summary-compaction feature.
import { optionTable } from "../token-budget/agents.mjs";
import { CUTS } from "./rules.mjs";

/** The plugin's file URL, as the patch names it. */
export const PLUGIN = new URL("./plugin.mjs", import.meta.url).href;

export default {
  id: "verbatim-tail",
  title: "Verbatim tail",
  summary: "What recent context a summary keeps word for word after it.",
  options: [
    {
      id: "retainPercent",
      kind: "slider",
      min: 0,
      max: 90,
      perAgent: true,
      label: "Keep word for word (% of the budget)",
      help: "The newest messages a summary keeps as they are, as a share of the prompt budget. Kept below the compaction threshold.",
      presets: { littlewhale: 25, deepseek: 16, kilo: 25, unsloth: 30 },
      from: { deepseek: "retainRatio 0.16", kilo: "preserve_recent_tokens: 25% of usable", unsloth: "TAIL_BUDGET_SHARE 0.3" },
    },
    {
      id: "retainMinTokens",
      kind: "number",
      min: 0,
      max: 1000000,
      perAgent: true,
      advanced: true,
      label: "Keep at least (tokens)",
      help: "The tail holds at least this many tokens.",
      presets: { littlewhale: 0, deepseek: 0, kilo: 2000, unsloth: 0 },
      from: { kilo: "clamp(…, 2000, 15000)" },
    },
    {
      id: "retainMaxTokens",
      kind: "number",
      min: 0,
      max: 1000000,
      unlimited: true,
      perAgent: true,
      advanced: true,
      label: "Keep at most (tokens)",
      help: "The tail holds at most this many tokens.",
      presets: { littlewhale: null, deepseek: null, kilo: 15000, unsloth: 15000 },
      from: { kilo: "clamp(…, 2000, 15000)", unsloth: "TAIL_TOKENS 15000" },
    },
    {
      id: "tailTurns",
      kind: "number",
      min: 0,
      max: 100,
      unlimited: true,
      perAgent: true,
      advanced: true,
      label: "Keep at most (user turns)",
      help: "The tail holds at most this many of the user's turns.",
      presets: { littlewhale: null, deepseek: null, kilo: 2, unsloth: null },
      from: { kilo: "tail_turns 2" },
    },
    {
      id: "tailCut",
      kind: "select",
      perAgent: true,
      advanced: true,
      label: "Where the tail may start",
      help: "Any message keeps the most; a turn's start never opens the tail inside a tool exchange.",
      choices: [
        { id: CUTS[0], label: "Any message", help: "Any message where no tool call is left without its result (DeepSeek Harness)." },
        { id: CUTS[1], label: "A turn's start", help: "A user message (Unsloth Studio)." },
        { id: CUTS[2], label: "Split a turn", help: "Whole turns, and part of the oldest when the whole does not fit (Kilo Code)." },
      ],
      presets: { littlewhale: "turnStart", deepseek: "anyMessage", kilo: "splitTurn", unsloth: "turnStart" },
      from: { deepseek: "selectCompactableRange", kilo: "tail_turns split", unsloth: "tail_start" },
    },
  ],
  behaviors: [
    { id: "tail-after-summary", text: "The first message after the summary is the first message of the tail, and the tail holds the retain target unless less is left.", on: "scripted" },
    { id: "tail-cuts", text: "turnStart opens the tail at a user message; splitTurn may open it inside a turn larger than the target; anyMessage at any message with no call left without its result.", on: "scripted" },
    { id: "tail-turns", text: "With tailTurns 2 the tail holds at most two user turns.", on: "scripted" },
    { id: "retain-clamp", text: "The tail target is the budget's share clamped between retainMinTokens and retainMaxTokens.", on: "scripted" },
    { id: "nothing-to-summarize", text: "When the tail would leave nothing to summarize, the summary is written with no tail but the current message.", on: "scripted" },
    { id: "retain-below-threshold", text: "A retain share at or above the compaction threshold is taken as one below it.", on: "scripted" },
  ],
  compile({ definition, options, optionsFor }) {
    return { root: [{ id: "littlewhale-verbatim-tail", name: PLUGIN, config: { table: optionTable({ definition, options, optionsFor }) } }] };
  },
};
