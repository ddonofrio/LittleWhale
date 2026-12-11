// What the harness form computes from the engine's option registry, shared by the server and the browser. The
// registry is what GET /api/harness/options answers (`optionRegistry`): the groups a client shows features in, each
// feature with its options, and the presets with their values. Nothing here touches the page or a file. See
// web/README.md, "Harnesses".

/** The preset a harness's values start from, and the one an option takes until the user sets it. */
export const DEFAULT_PRESET = "littlewhale";

/** The group of a feature the engine lists under none. */
const OTHER_GROUP = { id: "other", title: "Other" };

/**
 * The control the form draws for each kind of option, and for each kind of field of a `rules` option, in a few
 * words. harnesses.js draws one control per entry; an option or field of a kind not listed here has no control.
 */
export const CONTROLS = { toggle: "switch", select: "list", number: "number field", slider: "slider", text: "text field", list: "editor of lines", rules: "table of rules" };
export const FIELD_CONTROLS = { toggle: "check box", select: "list", number: "number field", slider: "number field", text: "text field", list: "text field of items separated by commas" };

/**
 * The options and fields of a registry's features that the form has no control for, as `feature/option` or
 * `feature/option/field` with their kind. Empty when every one has a control.
 * @param {{ id: string, options: object[] }[]} features
 * @returns {string[]}
 */
export function missingControls(features) {
  const missing = [];
  for (const feature of features) {
    for (const option of feature.options) {
      if (!Object.hasOwn(CONTROLS, option.kind)) missing.push(`${feature.id}/${option.id} (${option.kind})`);
      if (option.kind === "rules" && !(option.fields ?? []).length) missing.push(`${feature.id}/${option.id} (rules without fields)`);
      for (const field of option.fields ?? []) {
        if (!Object.hasOwn(FIELD_CONTROLS, field.kind)) missing.push(`${feature.id}/${option.id}/${field.id} (${field.kind})`);
        else if (field.kind === "select" && !field.choices?.length) missing.push(`${feature.id}/${option.id}/${field.id} (select without choices)`);
      }
    }
  }
  return missing;
}

/** The fields of an option (or of a field of a `rules` option) a form draws from; `presets` and `from` stay out. */
const OPTION_FIELDS = ["id", "kind", "label", "help", "min", "max", "unlimited", "choices", "fields", "maxItems", "maxLength", "perAgent", "advanced", "when"];

/**
 * The registry a form draws: the engine's features under their groups, in order, and its presets with their values.
 * @param {{ id: string, group: { id: string, title: string } | null, title: string, summary?: string, options: object[] }[]} features  `engine.options()`
 * @param {{ id: string, label: string, summary?: string, values: object }[]} presets  `engine.presets()`
 */
export function optionRegistry(features, presets) {
  const groups = [];
  for (const feature of features) {
    const of = feature.group ?? OTHER_GROUP;
    let group = groups.find((item) => item.id === of.id);
    if (!group) groups.push((group = { id: of.id, title: of.title, features: [] }));
    group.features.push({ id: feature.id, title: feature.title, summary: feature.summary ?? "", options: feature.options.map(formOption) });
  }
  return { groups, presets: presets.map((preset) => ({ id: preset.id, label: preset.label, summary: preset.summary ?? "", values: structuredClone(preset.values) })) };
}

function formOption(option) {
  const kept = {};
  for (const key of OPTION_FIELDS) {
    if (option[key] === undefined) continue;
    if (key === "fields") kept.fields = option.fields.map(formOption);
    else if (key === "choices") kept.choices = option.choices.map((choice) => ({ id: choice.id, label: choice.label, ...(choice.help ? { help: choice.help } : {}) }));
    else kept[key] = structuredClone(option[key]);
  }
  return kept;
}

/** Every feature of a registry, in order, each with the group it is shown in. */
export function featuresOf(registry) {
  return registry.groups.flatMap((group) => group.features.map((feature) => ({ ...feature, group })));
}

/** A feature and one of its options, or nulls. */
export function findOption(registry, featureId, optionId) {
  const feature = featuresOf(registry).find((item) => item.id === featureId) ?? null;
  return { feature, option: feature?.options.find((item) => item.id === optionId) ?? null };
}

/** A preset's values for every option, copied so they can be changed. */
export function presetOptions(registry, presetId = DEFAULT_PRESET) {
  const preset = registry.presets.find((item) => item.id === presetId);
  return preset ? structuredClone(preset.values) : {};
}

/**
 * A harness's options with a value for every option of the registry: the value given where the registry knows the
 * option, else the default preset's. An option the registry does not know is dropped.
 * @returns {Record<string, Record<string, unknown>>}
 */
export function completeOptions(registry, options = {}) {
  const complete = presetOptions(registry, DEFAULT_PRESET);
  for (const feature of featuresOf(registry)) {
    for (const option of feature.options) {
      if (Object.hasOwn(options?.[feature.id] ?? {}, option.id)) (complete[feature.id] ??= {})[option.id] = structuredClone(options[feature.id][option.id]);
    }
  }
  return complete;
}

/** An agent's own values, keeping only the options the registry lets differ per agent, and only agents with any. */
export function completeAgentOptions(registry, agentOptions = {}) {
  const kept = {};
  for (const [agentId, byFeature] of Object.entries(agentOptions ?? {})) {
    for (const feature of featuresOf(registry)) {
      for (const option of feature.options) {
        if (option.perAgent && Object.hasOwn(byFeature?.[feature.id] ?? {}, option.id)) ((kept[agentId] ??= {})[feature.id] ??= {})[option.id] = structuredClone(byFeature[feature.id][option.id]);
      }
    }
  }
  return kept;
}

/** Whether two JSON values are equal. */
export function sameValue(a, b) {
  if (a === b) return true;
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((item, index) => sameValue(item, b[index]));
  if (a && b && typeof a === "object" && typeof b === "object" && !Array.isArray(b)) {
    const keys = Object.keys(a);
    return keys.length === Object.keys(b).length && keys.every((key) => Object.hasOwn(b, key) && sameValue(a[key], b[key]));
  }
  return false;
}

/** The options whose value differs from a preset's, as `[{ featureId, optionId }]`; a missing value differs. */
export function changedFrom(registry, options, presetId) {
  const values = registry.presets.find((item) => item.id === presetId)?.values ?? {};
  const changed = [];
  for (const feature of featuresOf(registry)) {
    for (const option of feature.options) {
      const given = options?.[feature.id];
      if (!given || !Object.hasOwn(given, option.id) || !sameValue(given[option.id], values[feature.id]?.[option.id])) changed.push({ featureId: feature.id, optionId: option.id });
    }
  }
  return changed;
}

/**
 * The preset a harness's values are nearest to: the one fewest options differ from, the earlier in the registry's
 * order on a tie, so LittleWhale's wins among equals. `changed` lists the options that differ from it, as the
 * engine's `matchPreset(features, options, preset).changed` does.
 * @returns {{ preset: string, label: string, changed: { featureId: string, optionId: string }[] }}
 */
export function nearestPreset(registry, options) {
  let best = null;
  for (const preset of registry.presets) {
    const changed = changedFrom(registry, options, preset.id);
    if (!best || changed.length < best.changed.length) best = { preset: preset.id, label: preset.label, changed };
  }
  return best ?? { preset: DEFAULT_PRESET, label: DEFAULT_PRESET, changed: [] };
}

/** Where the values stand, in words: "LittleWhale values", or "LittleWhale values, 3 changed". */
export function presetStatus(nearest) {
  const count = nearest.changed.length;
  return count ? `${nearest.label} values, ${count} changed` : `${nearest.label} values`;
}

/** A key for one option of one feature. */
export const optionKey = (featureId, optionId) => `${featureId}/${optionId}`;

/** How many options differ, by group and by feature: `{ groups: Map<id, n>, features: Map<id, n> }`. */
export function changedCounts(registry, changed) {
  const groups = new Map();
  const features = new Map();
  const groupOf = new Map(featuresOf(registry).map((feature) => [feature.id, feature.group.id]));
  for (const { featureId } of changed) {
    features.set(featureId, (features.get(featureId) ?? 0) + 1);
    const group = groupOf.get(featureId);
    if (group) groups.set(group, (groups.get(group) ?? 0) + 1);
  }
  return { groups, features };
}

/**
 * Whether an option matters with its feature's values: its `when` names another option of the feature and the
 * values that one must have. An option without `when` always matters.
 * @param {object} option
 * @param {Record<string, unknown>} values  the feature's values, option id → value
 */
export function whenHolds(option, values) {
  if (!option.when) return true;
  return option.when.is.some((value) => sameValue(value, values?.[option.when.option]));
}

/** What an option's `when` asks for, in words: "Used when “Text tool calls” is On." Null without `when`. */
export function whenText(feature, option) {
  if (!option.when) return null;
  const other = feature.options.find((item) => item.id === option.when.option);
  if (!other) return null;
  const values = option.when.is.map((value) => valueText(other, value));
  const last = values.pop();
  return `Used when “${other.label}” is ${values.length ? `${values.join(", ")} or ${last}` : last}.`;
}

/** A value as the form says it: On, Off, a choice's label, No limit, a percent, or a count of items. */
export function valueText(option, value) {
  switch (option.kind) {
    case "toggle":
      return value ? "On" : "Off";
    case "select":
      return option.choices?.find((choice) => choice.id === value)?.label ?? String(value);
    case "number":
      return value === null ? "No limit" : String(value);
    case "slider":
      return `${value}%`;
    case "text":
      return value ? `“${value}”` : "empty";
    case "list":
      return Array.isArray(value) && value.length ? value.join(", ") : "none";
    case "rules":
      return Array.isArray(value) ? `${value.length} rule${value.length === 1 ? "" : "s"}` : "none";
    default:
      return JSON.stringify(value);
  }
}

/** The words of a search, lowercased. */
const wordsOf = (query) => String(query ?? "").toLowerCase().split(/\s+/).filter(Boolean);

/** Whether every word of a search is in an option's label or help, its feature's title, or its group's title. */
export function optionMatches(words, group, feature, option) {
  const text = [option.label, option.help, feature.title, group.title].filter(Boolean).join("\n").toLowerCase();
  return words.every((word) => text.includes(word));
}

/**
 * The options the form's right pane shows, as blocks of one feature each.
 * - A search shows every option that matches it, across groups; without one, `selection` chooses a group
 *   (`{ group }`) or a feature (`{ feature }`), the first group when it names neither.
 * - An option marked `advanced` is shown with `advanced` (All options), or when its value is changed.
 * - `changedOnly` shows only changed options; `changed` is the set of `optionKey`s that differ from the nearest preset.
 * Each block holds the feature, its group, the options shown, and `hidden`, how many of its options are not shown.
 * A search or Changed only leaves out the features with nothing to show.
 * @returns {{ group: object, feature: object, options: object[], hidden: number }[]}
 */
export function visibleOptions(registry, { query = "", selection = null, advanced = false, changedOnly = false, changed = new Set() } = {}) {
  const words = wordsOf(query);
  const searching = words.length > 0;
  let features = featuresOf(registry);
  if (!searching) {
    if (selection?.feature) features = features.filter((feature) => feature.id === selection.feature);
    else features = features.filter((feature) => feature.group.id === (selection?.group ?? registry.groups[0]?.id));
  }
  const blocks = [];
  for (const feature of features) {
    const options = feature.options.filter((option) => {
      const isChanged = changed.has(optionKey(feature.id, option.id));
      if (changedOnly && !isChanged) return false;
      if (option.advanced && !advanced && !isChanged) return false;
      return !searching || optionMatches(words, feature.group, feature, option);
    });
    if ((searching || changedOnly) && !options.length) continue;
    blocks.push({ group: feature.group, feature, options, hidden: feature.options.length - options.length });
  }
  return blocks;
}

/** Whether a feature has options that may differ per agent. */
export const hasPerAgent = (feature) => feature.options.some((option) => option.perAgent);

/**
 * The value an option has for an agent: the agent's own when it has one, else the one for every agent.
 * @param {{ options: object, agentOptions: object }} harness
 * @param {string | null} agentId  null for every agent
 */
export function effectiveValue(harness, agentId, featureId, optionId) {
  const own = agentId ? harness.agentOptions?.[agentId]?.[featureId] : undefined;
  if (own && Object.hasOwn(own, optionId)) return own[optionId];
  return harness.options?.[featureId]?.[optionId];
}

/** A feature's values for an agent: its own over the ones for every agent. */
export function effectiveFeatureValues(harness, agentId, featureId) {
  return { ...harness.options?.[featureId], ...(agentId ? harness.agentOptions?.[agentId]?.[featureId] : {}) };
}

/** Whether an agent has its own value for an option. */
export const hasOwnValue = (harness, agentId, featureId, optionId) => Object.hasOwn(harness.agentOptions?.[agentId]?.[featureId] ?? {}, optionId);

/** Whether any agent has its own value for an option of a feature: For each agent starts on when one does. */
export const anyAgentValue = (harness, featureId) => Object.values(harness.agentOptions ?? {}).some((byFeature) => Object.keys(byFeature?.[featureId] ?? {}).length > 0);

/**
 * The tabs of a feature's For each agent: Every agent, then one per agent of the harness's swarms, in their order.
 * @param {{ swarmIds: string[] }} harness
 * @param {{ id: string, agents: { agentId: string }[] }[]} swarms
 * @param {{ id: string, name: string }[]} agents
 * @returns {{ id: string | null, label: string }[]}
 */
export function agentTabs(harness, swarms, agents) {
  const tabs = [{ id: null, label: "Every agent" }];
  for (const swarmId of harness.swarmIds) {
    for (const member of swarms.find((swarm) => swarm.id === swarmId)?.agents ?? []) {
      if (tabs.some((tab) => tab.id === member.agentId)) continue;
      tabs.push({ id: member.agentId, label: agents.find((agent) => agent.id === member.agentId)?.name ?? "An agent that no longer exists" });
    }
  }
  return tabs;
}

/**
 * Set an agent's own value, or with `undefined` go back to the one for every agent; an agent left with no value of
 * its own is dropped. Changes `harness.agentOptions` in place.
 */
export function setAgentValue(harness, agentId, featureId, optionId, value) {
  harness.agentOptions ??= {};
  if (value === undefined) {
    const own = harness.agentOptions[agentId]?.[featureId];
    if (!own) return;
    delete own[optionId];
    if (!Object.keys(own).length) delete harness.agentOptions[agentId][featureId];
    if (!Object.keys(harness.agentOptions[agentId]).length) delete harness.agentOptions[agentId];
    return;
  }
  ((harness.agentOptions[agentId] ??= {})[featureId] ??= {})[optionId] = value;
}

/** Drop every agent's own values of a feature, as turning For each agent off does. Changes `harness` in place. */
export function clearAgentValues(harness, featureId) {
  for (const agentId of Object.keys(harness.agentOptions ?? {})) {
    delete harness.agentOptions[agentId][featureId];
    if (!Object.keys(harness.agentOptions[agentId]).length) delete harness.agentOptions[agentId];
  }
}

/** A new value for a rule of a `rules` option: each field's least value. */
export function newRule(option) {
  return Object.fromEntries(
    (option.fields ?? []).map((field) => {
      switch (field.kind) {
        case "toggle":
          return [field.id, false];
        case "select":
          return [field.id, field.choices[0].id];
        case "number":
        case "slider":
          return [field.id, field.min];
        case "list":
          return [field.id, []];
        default:
          return [field.id, ""];
      }
    }),
  );
}

/**
 * What a user may do to a live agent of a harness, from the harness's values: each control shows only when the
 * harness turns its feature on for that agent. `agentId` null for the harness's own values.
 * @param {{ options: object, agentOptions?: object }} harness
 * @param {string | null} agentId
 * @returns {{ permissionMode: boolean, planMode: boolean, goal: boolean, compact: boolean, workingDirectory: boolean,
 *   fileHistory: boolean, revert: boolean, transcriptImport: boolean, startMode: string | null }}
 */
export function liveControls(harness, agentId = null) {
  const value = (featureId, optionId) => effectiveValue(harness, agentId, featureId, optionId);
  const has = (featureId) => Object.hasOwn(harness.options ?? {}, featureId);
  const history = value("file-history-revert", "fileHistory");
  return {
    permissionMode: value("permission-modes", "sessionModeOverride") === true,
    startMode: value("permission-modes", "permissionMode") ?? null,
    planMode: value("plan-mode", "planMode") === true,
    goal: value("goal-mode", "goals") === true,
    compact: has("compaction-triggers"),
    workingDirectory: has("project-workspace"),
    fileHistory: typeof history === "string" && history !== "off",
    revert: typeof history === "string" && history !== "off" && value("file-history-revert", "revert") === true,
    transcriptImport: value("session-store", "transcriptImport") === true,
  };
}

/** The permission modes a live session may be put in, in the words the form uses. */
export const PERMISSION_MODES = [
  { id: "read-only", label: "Read only" },
  { id: "ask", label: "Ask before everything" },
  { id: "auto", label: "Ask about what is risky" },
  { id: "rules", label: "Follow the rules" },
  { id: "off", label: "Ask about nothing, classify shells" },
  { id: "full", label: "Ask about nothing" },
];

/**
 * What something cost, in a line: dollars (or tokens alone, counted in tokens only), requests, and the models that
 * have no price. Null without a cost.
 * @param {{ requests: number, tokens: object, cost: number | null, unpriced: string[], estimated: number } | null} cost
 */
export function costText(cost) {
  if (!cost || !cost.requests) return null;
  const tokens = Object.values(cost.tokens ?? {}).reduce((sum, n) => sum + (n || 0), 0);
  const money = typeof cost.cost === "number" ? `$${cost.cost < 0.01 && cost.cost > 0 ? cost.cost.toFixed(4) : cost.cost.toFixed(2)}` : null;
  const parts = [money, `${cost.requests} request${cost.requests === 1 ? "" : "s"}`, `${tokens.toLocaleString("en")} tokens`];
  if (cost.estimated) parts.push(`${cost.estimated} estimated`);
  const unpriced = cost.unpriced?.length ? `; no price for ${cost.unpriced.join(", ")}` : "";
  return `${parts.filter(Boolean).join(" · ")}${unpriced}`;
}
