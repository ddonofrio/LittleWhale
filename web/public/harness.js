// A harness's definition, shared by the server and the browser. A harness runs one or more swarms: it enforces
// what each swarm allows (swarm.js), and adds the options of a harness of its own, gathered from the three
// harnesses LittleWhale draws on (DeepSeek Harness, Kilo Code, Unsloth Studio), and how each agent's context
// window is compacted. A new harness starts with DeepSeek Harness's values. See web/README.md, "Harnesses".

export const PRESETS = [
  { id: "deepseek", label: "DeepSeek Harness" },
  { id: "kilo", label: "Kilo Code" },
  { id: "unsloth", label: "Unsloth Studio" },
];
export const DEFAULT_PRESET = "deepseek";

export const LIMITS = { name: 80, swarms: 16 };

/**
 * The options of a harness, in the order the form shows them. Each says what every harness calls it (`from`,
 * "—" where it has no such option) and the value each starts with (`presets`); a harness without the option
 * starts with DeepSeek Harness's value. A number that may be unlimited holds null for "no limit".
 *   number  an integer in [min, max]; `unlimited` allows null
 *   toggle  true or false
 *   select  one of `choices`
 *   slider  an integer percent in [min, max]
 */
export const RUN_OPTIONS = [
  {
    id: "maxSteps",
    group: "Turns",
    kind: "number",
    min: 1,
    max: 10000,
    unlimited: true,
    label: "Steps an agent takes in a turn before it must answer in text",
    from: { deepseek: "—", kilo: "agent steps", unsloth: "—" },
    presets: { deepseek: null },
  },
  {
    id: "maxToolCallsPerMessage",
    group: "Turns",
    kind: "number",
    min: 1,
    max: 9999,
    unlimited: true,
    label: "Tool calls an agent makes in a turn",
    from: { deepseek: "—", kilo: "—", unsloth: "max_tool_calls_per_message" },
    presets: { deepseek: null, unsloth: 50 },
  },
  {
    id: "maxParallelToolCalls",
    group: "Turns",
    kind: "number",
    min: 1,
    max: 64,
    label: "Tool calls running at the same time in one step (1 runs them one by one)",
    from: { deepseek: "agent-loop maxParallelToolCalls", kilo: "—", unsloth: "—" },
    presets: { deepseek: 10 },
  },
  {
    id: "toolTimeout",
    group: "Turns",
    kind: "number",
    min: 1,
    max: 86400,
    unlimited: true,
    label: "Seconds a tool call may run",
    from: { deepseek: "—", kilo: "—", unsloth: "tool_call_timeout" },
    presets: { deepseek: null, unsloth: 300 },
  },
  {
    id: "modelRetries",
    group: "Turns",
    kind: "number",
    min: 0,
    max: 100,
    unlimited: true,
    label: "Retries of a failed model request",
    from: { deepseek: "retryPolicy (five retries)", kilo: "session retry, with backoff, without limit", unsloth: "—" },
    presets: { deepseek: 5, kilo: null },
  },
  {
    id: "repeatAction",
    group: "Repeated tool calls",
    kind: "select",
    choices: [
      { id: "off", label: "Nothing" },
      { id: "remind", label: "Remind the agent that it is repeating itself" },
      { id: "ask", label: "Stop and ask the user whether to go on" },
      { id: "skip", label: "Do not run it again: answer that its result still holds" },
    ],
    label: "When an agent calls the same tool with the same arguments, one call after another",
    from: { deepseek: "repeat-tool-reminder", kilo: "doom_loop permission (ask)", unsloth: "deduplicate_tool_calls" },
    presets: { deepseek: "remind", kilo: "ask", unsloth: "skip" },
  },
  {
    id: "repeatLimit",
    group: "Repeated tool calls",
    kind: "number",
    min: 2,
    max: 100,
    label: "Identical calls in a row that count as repeating",
    from: { deepseek: "thresholds, first of 3, 5, 8", kilo: "DOOM_LOOP_THRESHOLD", unsloth: "the second identical call" },
    presets: { deepseek: 3, kilo: 3, unsloth: 2 },
  },
  {
    id: "healToolCalls",
    group: "Tool calls",
    kind: "toggle",
    label: "Repair malformed tool calls in the model's output",
    from: { deepseek: "—", kilo: "—", unsloth: "auto_heal_tool_calls" },
    presets: { deepseek: false, unsloth: true },
  },
  {
    id: "nudgeToolCalls",
    group: "Tool calls",
    kind: "toggle",
    label: "Nudge a model that stops at a plan instead of calling a tool",
    from: { deepseek: "—", kilo: "—", unsloth: "nudge_tool_calls (off)" },
    presets: { deepseek: false },
  },
  {
    id: "toolOutputMaxLines",
    group: "Tool output",
    kind: "number",
    min: 1,
    max: 1000000,
    unlimited: true,
    label: "Lines of a tool's output the agent sees; the rest is saved to a file",
    from: { deepseek: "—", kilo: "tool_output max_lines", unsloth: "—" },
    presets: { deepseek: null, kilo: 2000 },
  },
  {
    id: "toolOutputMaxBytes",
    group: "Tool output",
    kind: "number",
    min: 1,
    max: 100000000,
    unlimited: true,
    label: "Bytes of a tool's output the agent sees; the rest is saved to a file",
    from: { deepseek: "—", kilo: "tool_output max_bytes", unsloth: "—" },
    presets: { deepseek: null, kilo: 51200 },
  },
  {
    id: "maxDepth",
    group: "Subagents",
    kind: "number",
    min: 1,
    max: 8,
    label: "Levels of subagents: 1 lets the agents a swarm starts launch subagents, and those launch none",
    from: { deepseek: "subagent maxDepth", kilo: "subagents have no task tool", unsloth: "—" },
    presets: { deepseek: 1, kilo: 1 },
  },
];

/** How an agent's context window is compacted: the same for every agent, or chosen for each. */
export const COMPACTION_OPTIONS = [
  {
    id: "auto",
    kind: "toggle",
    label: "Compact automatically when the context fills up",
    from: { deepseek: "auto", kilo: "compaction auto", unsloth: "context_overflow truncate_oldest" },
    presets: { deepseek: true },
  },
  {
    id: "strategy",
    kind: "select",
    choices: [
      { id: "summary", label: "Summarize the older turns" },
      { id: "rolling", label: "Drop the oldest turns, just enough each time" },
      { id: "checkpoint", label: "Keep only the latest turn and the standing instructions" },
    ],
    label: "How",
    from: { deepseek: "summary", kilo: "summary", unsloth: "compaction_mode" },
    presets: { deepseek: "summary" },
  },
  {
    id: "thresholdPercent",
    kind: "slider",
    min: 10,
    max: 100,
    label: "Compact at this share of the model's context window",
    from: { deepseek: "thresholdRatio", kilo: "threshold_percent (unset: when the window is full)", unsloth: "compaction_percent" },
    presets: { deepseek: 75, kilo: 100, unsloth: 75 },
  },
  {
    id: "retainPercent",
    kind: "slider",
    min: 0,
    max: 90,
    label: "Recent context kept word for word, as a share of the window left after the answer",
    from: { deepseek: "retainRatio", kilo: "preserve_recent_tokens (a quarter of the usable window)", unsloth: "—" },
    presets: { deepseek: 16, kilo: 25 },
  },
  {
    id: "headroomPercent",
    kind: "slider",
    min: 0,
    max: 90,
    label: "Extra share dropped when dropping turns, so the next compactions come later",
    from: { deepseek: "—", kilo: "—", unsloth: "compaction_headroom_ratio" },
    presets: { deepseek: 0, unsloth: 25 },
  },
  {
    id: "tailTurns",
    kind: "number",
    min: 0,
    max: 100,
    unlimited: true,
    label: "Recent turns kept word for word, at most",
    from: { deepseek: "—", kilo: "tail_turns", unsloth: "—" },
    presets: { deepseek: null, kilo: 2 },
  },
  {
    id: "reservedTokens",
    kind: "number",
    min: 0,
    max: 1000000,
    unlimited: true,
    label: "Tokens kept free so compacting itself fits (empty: the model's output limit)",
    from: { deepseek: "the request's output cap", kilo: "reserved (20,000)", unsloth: "—" },
    presets: { deepseek: null, kilo: 20000 },
  },
  {
    id: "summaryMaxTokens",
    kind: "number",
    min: 1,
    max: 1000000,
    label: "Tokens a summary may take",
    from: { deepseek: "maxTokens", kilo: "—", unsloth: "—" },
    presets: { deepseek: 8192 },
  },
  {
    id: "compactionRetries",
    kind: "number",
    min: 0,
    max: 10,
    label: "Further compactions when the context is still over the mark",
    from: { deepseek: "compactionRetries", kilo: "—", unsloth: "—" },
    presets: { deepseek: 1 },
  },
  {
    id: "overflowRetries",
    kind: "number",
    min: 0,
    max: 10,
    label: "Retries after the provider says the context overflowed (0: none)",
    from: { deepseek: "maxOverflowRetries", kilo: "—", unsloth: "—" },
    presets: { deepseek: 1 },
  },
  {
    id: "pruneToolResults",
    kind: "toggle",
    label: "Cut long tool results to their beginning and end before summarizing",
    from: { deepseek: "compaction-tool-result-pruner", kilo: "compaction prune", unsloth: "—" },
    presets: { deepseek: true },
  },
  {
    id: "pruneThresholdChars",
    kind: "number",
    min: 1,
    max: 10000000,
    label: "Characters of a tool result above which it is cut",
    from: { deepseek: "thresholdChars", kilo: "—", unsloth: "—" },
    presets: { deepseek: 8192 },
  },
  {
    id: "pruneHeadChars",
    kind: "number",
    min: 0,
    max: 10000000,
    label: "Characters kept from its beginning",
    from: { deepseek: "headChars", kilo: "—", unsloth: "—" },
    presets: { deepseek: 4096 },
  },
  {
    id: "pruneTailChars",
    kind: "number",
    min: 0,
    max: 10000000,
    label: "Characters kept from its end",
    from: { deepseek: "tailChars", kilo: "—", unsloth: "—" },
    presets: { deepseek: 1024 },
  },
];

export const COMPACTION_SCOPES = [
  { id: "all", label: "The same for every agent" },
  { id: "perAgent", label: "Choose for each agent" },
];

const UUID = /^[a-f0-9-]{36}$/;
const presetIds = new Set(PRESETS.map((preset) => preset.id));

/** The value an option starts with in a preset: the preset's own, else DeepSeek Harness's. */
export function presetValue(option, preset) {
  return Object.hasOwn(option.presets, preset) ? option.presets[preset] : option.presets[DEFAULT_PRESET];
}

/** Every option of a list with a preset's values. */
export function presetValues(options, preset = DEFAULT_PRESET) {
  return Object.fromEntries(options.map((option) => [option.id, presetValue(option, preset)]));
}

/** A whole new harness of a preset: no swarm yet, its run options, and one compaction for every agent. */
export function newHarness(preset = DEFAULT_PRESET) {
  return normalizeHarness({ preset });
}

/**
 * Check and complete a harness's fields; null when they are not well formed. What a harness leaves out takes its
 * preset's value, DeepSeek Harness's when it names none. Swarms repeat once. With `known`, swarms and agents that
 * do not exist are dropped. A compaction keeps less recent context than its mark: a retained share at or over the
 * mark is lowered to just under it.
 * @param {unknown} value
 * @param {{ swarmIds?: Set<string>, agentIds?: Set<string> }} [known]
 */
export function normalizeHarness(value, known = {}) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const { name = "", preset = DEFAULT_PRESET, swarmIds = [], run = {}, compaction = {} } = value;
  if (typeof name !== "string" || name.length > LIMITS.name) return null;
  if (!presetIds.has(preset)) return null;
  if (!Array.isArray(swarmIds) || swarmIds.length > LIMITS.swarms) return null;
  if (!swarmIds.every((id) => typeof id === "string" && UUID.test(id))) return null;
  const swarms = [...new Set(swarmIds)].filter((id) => !known.swarmIds || known.swarmIds.has(id));

  const runValues = toValues(RUN_OPTIONS, run, preset);
  if (!runValues) return null;

  if (!compaction || typeof compaction !== "object" || Array.isArray(compaction)) return null;
  const { scope = "all", all = {}, agents = {} } = compaction;
  if (!COMPACTION_SCOPES.some((item) => item.id === scope)) return null;
  const allValues = toCompaction(all, preset);
  if (!allValues) return null;
  if (!agents || typeof agents !== "object" || Array.isArray(agents)) return null;
  const perAgent = {};
  for (const [agentId, values] of Object.entries(agents)) {
    if (!UUID.test(agentId)) return null;
    // An agent's own compaction starts from the one for every agent.
    const fields = toCompaction({ ...allValues, ...values }, preset);
    if (!fields) return null;
    if (!known.agentIds || known.agentIds.has(agentId)) perAgent[agentId] = fields;
  }

  return {
    name: name.trim() || "New Harness",
    preset,
    swarmIds: swarms,
    run: runValues,
    compaction: { scope, all: allValues, agents: perAgent },
  };
}

function toCompaction(value, preset) {
  const values = toValues(COMPACTION_OPTIONS, value, preset);
  if (values && values.retainPercent >= values.thresholdPercent) values.retainPercent = values.thresholdPercent - 1;
  return values;
}

function toValues(options, value, preset) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const values = {};
  for (const option of options) {
    const given = Object.hasOwn(value, option.id) ? value[option.id] : presetValue(option, preset);
    if (!valid(option, given)) return null;
    values[option.id] = given;
  }
  return values;
}

/** Whether a value fits an option. */
export function valid(option, value) {
  switch (option.kind) {
    case "toggle":
      return typeof value === "boolean";
    case "select":
      return option.choices.some((choice) => choice.id === value);
    default:
      if (value === null) return option.unlimited === true;
      return Number.isInteger(value) && value >= option.min && value <= option.max;
  }
}

/** The agents of a harness's swarms, each once, in the order the swarms list them. */
export function harnessAgentIds(harness, swarms) {
  const ids = [];
  for (const swarmId of harness.swarmIds) {
    for (const member of swarms.find((swarm) => swarm.id === swarmId)?.agents ?? []) {
      if (!ids.includes(member.agentId)) ids.push(member.agentId);
    }
  }
  return ids;
}

/** The compaction an agent runs with: its own when the harness chooses for each agent, else the shared one. */
export function compactionFor(harness, agentId) {
  return harness.compaction.scope === "perAgent" ? (harness.compaction.agents[agentId] ?? harness.compaction.all) : harness.compaction.all;
}
