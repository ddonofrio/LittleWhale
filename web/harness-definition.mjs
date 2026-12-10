// What a saved harness becomes for the engine (engine/docs/api.md): an engine definition and the providers' keys.
// A saved harness, its swarms, their agents, and the providers they use are turned into a definition
// (engine/definition/README.md); keys go in `secrets`, never in the definition. A harness still saved in the Web
// interface's shape (web/public/harness.js: `preset`, `run`, `compaction`) has each old option mapped to the engine
// option that now does its job; the old preset names the definition's preset for everything else, and an old
// option with no engine option is named in the notes. This module touches no file and starts nothing.
import { CUSTOM, catalogEntry } from "./public/provider-catalog.js";
import { SCALE, hasLevels } from "./public/reasoning-effort.js";
import { effortCapabilities } from "./reasoning-effort.mjs";
import { SAMPLING_FIELDS, unslothSamplingForIds } from "./unsloth-sampling.mjs";

/**
 * The reasoning levels a model offers at a provider, as the Web knows them (reasoning-effort.mjs), lowest first;
 * null for a model that takes no level, only thinking on or off, or none. `listed` is the provider's listing of it.
 */
export function effortsOf(provider, modelId, listed = null) {
  const caps = effortCapabilities(provider, modelId, listed?.reasoning ?? null);
  if (!hasLevels(caps)) return null;
  const levels = SCALE.filter((level) => caps.levels.includes(level) || (level === "none" && caps.supportsOff));
  return levels.length ? levels : null;
}

/** The protocols a definition's provider may speak; a catalog provider that LittleWhale cannot check is "other". */
const APIS = new Set(["openai", "anthropic", "google", "azure"]);

/** Unsloth's sampling keys as the definition names them, with the range the definition accepts. */
const SAMPLING_KEYS = {
  temperature: { key: "temperature", min: 0, max: 2 },
  top_p: { key: "topP", min: 0, max: 1 },
  top_k: { key: "topK", min: 0, max: Infinity, integer: true },
  min_p: { key: "minP", min: 0, max: 1 },
  presence_penalty: { key: "presencePenalty", min: -2, max: 2 },
};

/** The smallest summary the summary-compaction feature writes, in tokens (its `summaryMaxTokens` minimum). */
const SUMMARY_MIN_TOKENS = 256;
/** The most compaction attempts the compaction-limits-and-refusals feature allows (its `compactionAttempts` maximum). */
const MAX_COMPACTION_ATTEMPTS = 10;

/**
 * The key a model's saved sampling settings go by in model-settings.json: its vendor and its id without the
 * provider's prefixes, as GET /api/models makes it (web/server.mjs, listModels).
 * @param {string} vendor
 * @param {string} modelId
 */
export function modelSettingsKey(vendor, modelId) {
  return `${vendor}\n${modelId.replace(/^accounts\/[^/]+\/models\//, "").replace(/^[^/]+\//, "").toLowerCase()}`;
}

/**
 * A model's sampling as the Web interface resolves it: Unsloth Studio's recommendation for the model, with the
 * values the user saved over it, in the definition's names. A top K of -1 (no limit) is left out.
 * @param {string} modelId
 * @param {Record<string, number> | null} saved  the saved values, by Unsloth's names
 * @returns {Record<string, number>}
 */
export function samplingOf(modelId, saved = null) {
  const values = { ...unslothSamplingForIds([modelId]).values, ...(saved ?? {}) };
  const sampling = {};
  for (const field of SAMPLING_FIELDS) {
    const target = SAMPLING_KEYS[field.key];
    const value = values[field.key];
    if (!target || typeof value !== "number" || !Number.isFinite(value) || value < target.min || value > target.max) continue;
    sampling[target.key] = target.integer ? Math.round(value) : value;
  }
  return sampling;
}

/**
 * The engine options a saved harness's run options set, by feature and option. Each old option goes to the
 * engine option that does its job now; one with no engine option is named in `dropped`.
 * @param {Record<string, unknown>} run  web/public/harness.js RUN_OPTIONS values
 * @returns {{ values: Record<string, Record<string, unknown>>, dropped: string[] }}
 */
export function runOptions(run) {
  const values = {};
  const set = (feature, option, value) => ((values[feature] ??= {})[option] = value);
  // A limit of tool calls in a turn is what Unsloth Studio calls the step limit: the smaller of the two holds.
  const limits = [run.maxSteps, run.maxToolCallsPerMessage].filter((value) => Number.isInteger(value));
  if (run.maxSteps !== undefined || run.maxToolCallsPerMessage !== undefined) set("step-limit", "maxSteps", limits.length ? Math.min(...limits) : null);
  if (run.maxParallelToolCalls !== undefined) set("tool-call-parallelism", "maxParallelToolCalls", run.maxParallelToolCalls);
  if (run.toolTimeout !== undefined) set("tool-call-timeout", "toolTimeout", run.toolTimeout);
  if (run.modelRetries !== undefined) set("model-request-retry", "modelRetries", run.modelRetries);
  if (run.repeatAction === "off") set("repeated-calls", "repeatDetection", "off");
  else if (run.repeatAction !== undefined) set("repeated-calls", "repeatAction", run.repeatAction);
  if (Number.isInteger(run.repeatLimit)) set("repeated-calls", "repeatThresholds", [{ count: run.repeatLimit }]);
  if (typeof run.healToolCalls === "boolean") set("text-tool-calls", "textToolCalls", run.healToolCalls);
  if (typeof run.nudgeToolCalls === "boolean") set("nudges", "actNudge", run.nudgeToolCalls);
  // An output limit left empty keeps the preset's own limit, as the runtime's own spill did before.
  if (Number.isInteger(run.toolOutputMaxLines)) set("tool-result-limits", "toolResultMaxLines", run.toolOutputMaxLines);
  if (Number.isInteger(run.toolOutputMaxBytes)) {
    set("tool-result-limits", "toolResultMaxSize", run.toolOutputMaxBytes);
    set("tool-result-limits", "toolResultSizeUnit", "bytes");
  }
  if (Number.isInteger(run.maxDepth)) set("subagents", "maxDepth", run.maxDepth);
  return { values, dropped: [] };
}

/**
 * The engine options one saved compaction sets, by feature and option; the tool-result pruning before a summary
 * has no engine option and is named in `dropped` when it is on.
 * @param {Record<string, unknown>} compaction  web/public/harness.js COMPACTION_OPTIONS values
 * @returns {{ values: Record<string, Record<string, unknown>>, dropped: string[] }}
 */
export function compactionOptions(compaction) {
  const values = {};
  const dropped = [];
  const set = (feature, option, value) => ((values[feature] ??= {})[option] = value);
  if (typeof compaction.auto === "boolean") set("compaction-triggers", "autoCompact", compaction.auto);
  if (typeof compaction.strategy === "string") set("compaction-strategy", "compactionStrategy", compaction.strategy);
  if (Number.isInteger(compaction.thresholdPercent)) set("compaction-triggers", "thresholdPercent", compaction.thresholdPercent);
  if (Number.isInteger(compaction.overflowRetries)) set("compaction-triggers", "overflowRetries", compaction.overflowRetries);
  if (Number.isInteger(compaction.retainPercent)) set("verbatim-tail", "retainPercent", compaction.retainPercent);
  if (compaction.tailTurns !== undefined) set("verbatim-tail", "tailTurns", compaction.tailTurns);
  if (Number.isInteger(compaction.headroomPercent)) set("rolling-drop", "headroomPercent", compaction.headroomPercent);
  if (compaction.reservedTokens !== undefined) set("token-budget", "reserveMaxTokens", compaction.reservedTokens);
  if (Number.isInteger(compaction.summaryMaxTokens)) set("summary-compaction", "summaryMaxTokens", Math.max(SUMMARY_MIN_TOKENS, compaction.summaryMaxTokens));
  if (Number.isInteger(compaction.compactionRetries)) set("compaction-limits-and-refusals", "compactionAttempts", Math.min(MAX_COMPACTION_ATTEMPTS, compaction.compactionRetries + 1));
  if (compaction.pruneToolResults === true) dropped.push("cutting long tool results to their beginning and end before summarizing (pruneToolResults)");
  return { values, dropped };
}

/**
 * The agents of a harness's swarms, each once, in the order the swarms list them.
 * @returns {object[]}
 */
function membersOf(harnessSwarms, agents) {
  const members = [];
  for (const swarm of harnessSwarms) {
    for (const member of swarm.agents) {
      const agent = agents.find((item) => item.id === member.agentId);
      if (agent && !members.includes(agent)) members.push(agent);
    }
  }
  return members;
}

/**
 * Build the engine definition of a saved harness.
 * @param {object} input
 * @param {object} input.harness  the saved harness (web/public/harness.js)
 * @param {object[]} input.swarms  every saved swarm
 * @param {object[]} input.agents  every saved agent
 * @param {object[]} input.providers  every saved provider, with its key
 * @param {Map<string, string>} input.prompts  prompt library path → text
 * @param {Map<string, string>} input.toolIds  tool library path → the tool's id
 * @param {Set<string> | null} [input.runnable]  the tool ids the engine runs; a tool it does not run is left out
 *   and named in the notes. Null keeps every tool
 * @param {{ id: string, options: { id: string, perAgent?: boolean }[] }[] | null} [input.features]  the engine's
 *   option registry (`engine.options()`); an option it does not declare is left out and named. Null keeps all
 * @param {Record<string, object[]>} [input.listings]  provider id → its model listing (web/model-listing.mjs)
 * @param {Record<string, Record<string, number>>} [input.modelSettings]  saved sampling, by model settings key
 * @param {Record<string, string | undefined>} [input.env]  where a provider's key comes from when none is saved
 * @returns {{ definition: object, secrets: Record<string, string>, notes: string[] }}
 */
export function harnessDefinition({ harness, swarms, agents, providers, prompts, toolIds, runnable = null, features = null, listings = {}, modelSettings = {}, env = {} }) {
  const notes = [];
  const harnessSwarms = harness.swarmIds.map((id) => swarms.find((swarm) => swarm.id === id)).filter(Boolean);
  const members = membersOf(harnessSwarms, agents);
  const used = new Map();

  const definitionAgents = members.map((agent) => {
    const models = [];
    for (const model of agent.models) {
      const provider = providers.find((item) => item.id === model.providerId);
      if (!provider) {
        notes.push(`${agent.name}: the provider of ${model.name || model.modelId} no longer exists, so that model is left out.`);
        continue;
      }
      used.set(provider.id, provider);
      const listed = (listings[provider.id] ?? []).find((item) => item.id === model.modelId) ?? null;
      const saved = modelSettings[modelSettingsKey(model.vendor || listed?.vendor || "", model.modelId)] ?? null;
      const input = [...new Set((listed?.input ?? []).filter((kind) => kind === "text" || kind === "image"))];
      const efforts = effortsOf(provider, model.modelId, listed);
      models.push({
        providerId: provider.id,
        modelId: model.modelId,
        ...(listed?.name || model.name ? { name: listed?.name || model.name } : {}),
        ...(Number.isInteger(listed?.contextWindow) && listed.contextWindow > 0 ? { contextWindow: listed.contextWindow } : {}),
        ...(Number.isInteger(listed?.maxOutput) && listed.maxOutput > 0 ? { maxOutput: listed.maxOutput } : {}),
        ...(input.length ? { input } : {}),
        ...(model.effort ? { effort: model.effort } : {}),
        ...(efforts ? { efforts } : {}),
        sampling: samplingOf(model.modelId, saved),
      });
    }
    const tools = [];
    const left = [];
    for (const path of agent.tools) {
      const id = toolIds.get(path) ?? path.split("/").pop().replace(/\.json$/, "").replaceAll("-", "_");
      if (tools.includes(id) || left.includes(id)) continue;
      if (runnable && !runnable.has(id)) left.push(id);
      else tools.push(id);
    }
    if (left.length) notes.push(`${agent.name}: the engine does not run ${left.join(", ")} yet, so ${left.length > 1 ? "they are" : "it is"} left out.`);
    const prompt = agent.prompts
      .map((item) => (item.text ?? prompts.get(item.path) ?? "").trim())
      .filter(Boolean)
      .join("\n\n");
    return { id: agent.id, name: agent.name, description: agent.description ?? "", toolDescription: agent.toolDescription ?? "", models, prompt, tools };
  });

  const definitionProviders = [];
  const secrets = {};
  for (const provider of used.values()) {
    const entry = catalogEntry(provider.kind);
    const api = provider.kind === CUSTOM ? (APIS.has(provider.api) ? provider.api : "openai") : APIS.has(entry?.api) ? entry.api : "other";
    definitionProviders.push({ id: provider.id, kind: provider.kind, api, baseURL: provider.baseURL || entry?.baseURL || "" });
    const key = provider.apiKey || (entry?.keyEnv ? env[entry.keyEnv] : "") || "";
    if (key) secrets[provider.id] = key;
  }

  const definitionSwarms = harnessSwarms.map((swarm) => ({
    id: swarm.id,
    name: swarm.name,
    agents: swarm.agents.filter((member) => members.some((agent) => agent.id === member.agentId)).map((member) => ({ agentId: member.agentId, startOnLaunch: member.startOnLaunch === true, ...(member.memory ? { memory: { ...member.memory } } : {}) })),
    switchModel: swarm.switchModel !== false,
    switchEffort: swarm.switchEffort !== false,
    subagents: { enabled: swarm.subagents?.enabled === true, agentIds: [...(swarm.subagents?.agentIds ?? [])], parallel: swarm.subagents?.parallel ?? 1, serial: swarm.subagents?.serial ?? 4, stopOthers: swarm.subagents?.stopOthers === true },
    messaging: swarm.messaging !== false,
  }));

  const { options, agentOptions, dropped } = harnessOptions(harness, members, features);
  if (dropped.length) notes.push(`This harness's ${dropped.join("; ")} ${dropped.length > 1 ? "have" : "has"} no engine option, so ${dropped.length > 1 ? "they are" : "it is"} left out.`);

  const definition = {
    version: 1,
    name: harness.name,
    preset: harness.preset,
    providers: definitionProviders,
    agents: definitionAgents,
    swarms: definitionSwarms,
    options,
    ...(Object.keys(agentOptions).length ? { agentOptions } : {}),
  };
  return { definition, secrets, notes };
}

/**
 * The definition's options and agent options from a saved harness: its run options, and its compaction, the same
 * for every agent or each agent's own. Only options the registry declares are kept; an agent's own value goes to
 * `agentOptions` when the option may differ per agent, else the shared compaction's value holds.
 * @returns {{ options: object, agentOptions: object, dropped: string[] }}
 */
function harnessOptions(harness, members, features) {
  const dropped = [];
  const declared = (featureId, optionId) => {
    if (!features) return { perAgent: true };
    return features.find((feature) => feature.id === featureId)?.options?.find((option) => option.id === optionId) ?? null;
  };
  const options = {};
  const keep = (target, values, onlyPerAgent = false) => {
    for (const [featureId, byOption] of Object.entries(values)) {
      for (const [optionId, value] of Object.entries(byOption)) {
        const option = declared(featureId, optionId);
        if (!option) {
          dropped.push(`${featureId} ${optionId}`);
          continue;
        }
        if (onlyPerAgent && !option.perAgent) continue;
        (target[featureId] ??= {})[optionId] = value;
      }
    }
  };
  const run = runOptions(harness.run ?? {});
  const shared = compactionOptions(harness.compaction?.all ?? {});
  keep(options, run.values);
  keep(options, shared.values);
  dropped.push(...run.dropped, ...shared.dropped);

  const agentOptions = {};
  if (harness.compaction?.scope === "perAgent") {
    for (const agent of members) {
      const own = harness.compaction.agents?.[agent.id];
      if (!own) continue;
      const mapped = compactionOptions(own);
      const values = {};
      keep(values, mapped.values, true);
      for (const text of mapped.dropped) if (!dropped.includes(text)) dropped.push(text);
      if (Object.keys(values).length) agentOptions[agent.id] = values;
    }
  }
  return { options, agentOptions, dropped: [...new Set(dropped)] };
}

/**
 * The id of a definition's lead, as the engine chooses it: in swarm order, the first agent that starts on launch
 * and has a model. Null when none does.
 * @param {object} definition
 * @returns {string | null}
 */
export function leadAgentId(definition) {
  for (const swarm of definition.swarms ?? []) {
    for (const member of swarm.agents ?? []) {
      if (member.startOnLaunch && definition.agents.find((agent) => agent.id === member.agentId)?.models.length) return member.agentId;
    }
  }
  return null;
}

/**
 * How each agent of a checked definition compacts, for the run's context view: `{auto, strategy, thresholdPercent}`
 * from its options, its own values over the shared ones; null for a value the definition does not set.
 * @param {object} definition  a definition completed by `engine.check`
 * @param {string} agentId
 * @returns {{ auto: boolean | null, strategy: string | null, thresholdPercent: number | null }}
 */
export function compactionOf(definition, agentId) {
  const value = (featureId, optionId) => definition.agentOptions?.[agentId]?.[featureId]?.[optionId] ?? definition.options?.[featureId]?.[optionId] ?? null;
  return { auto: value("compaction-triggers", "autoCompact"), strategy: value("compaction-strategy", "compactionStrategy"), thresholdPercent: value("compaction-triggers", "thresholdPercent") };
}
