// What a saved harness becomes for the engine (engine/docs/api.md): an engine definition and the providers' keys.
// A saved harness, its swarms, their agents, and the providers they use are turned into a definition
// (engine/definition/README.md); keys go in `secrets`, never in the definition. A harness holds a value for every
// engine option (web/public/harness.js); one the engine no longer declares is left out and named in the notes.
// A harness still stored in the shape saved before (`preset`, `run`, `compaction`) is converted when it is read
// (`convertOldHarness`): each old option goes to the engine option that now does its job, and its old preset gives
// every other value. This module touches no file and starts nothing.
import { createHash } from "node:crypto";
import { promptText } from "./public/agent.js";
import { CUSTOM, catalogEntry } from "./public/provider-catalog.js";
import { SCALE, hasLevels } from "./public/reasoning-effort.js";
import { declaredReasoning, effortCapabilities } from "./reasoning-effort.mjs";
import { findOption, presetOptions, sameValue } from "./public/harness-options.js";
import { modelKey } from "./public/model-key.js";
import { SAMPLING_FIELDS, unslothSamplingForIds } from "./unsloth-sampling.mjs";

/**
 * The reasoning levels a model offers at a provider, as the Web knows them (reasoning-effort.mjs), lowest first;
 * null for a model that takes no level, only thinking on or off, or none. `listed` is the provider's listing of it;
 * `declared` what the user declared of its reasoning, which replaces what the tables say.
 */
export function effortsOf(provider, modelId, listed = null, declared = null) {
  const caps = effortCapabilities(provider, modelId, listed?.reasoning ?? null, declared);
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
 * The key a model's saved settings go by in model-settings.json: the model's key (public/model-key.js), the
 * one GET /api/models gives each model.
 * @param {string} vendor
 * @param {string} modelId
 */
export function modelSettingsKey(vendor, modelId) {
  return modelKey(vendor, modelId);
}

/**
 * A model's sampling as the Web interface resolves it: Unsloth Studio's recommendation for the model, with the
 * values the user saved over it, in the definition's names. A top K of -1 (no limit) is left out. A field neither
 * gives is left out, so the provider keeps its own value (web/unsloth-sampling.mjs).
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
 * The engine options an old harness's run options set, by feature and option. Each old option goes to the
 * engine option that does its job now; one with no engine option is named in `dropped`.
 * @param {Record<string, unknown>} run  the `run` of a harness in the old shape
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
 * The engine options one old compaction sets, by feature and option. Its pruning of tool results goes to the
 * tool-result-pruning feature: on keeps each long result's head and tail once the context is under pressure, as
 * the old runtime did before compacting, and its three sizes keep their names; off prunes nothing.
 * @param {Record<string, unknown>} compaction  a compaction of a harness in the old shape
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
  if (typeof compaction.pruneToolResults === "boolean") {
    set("tool-result-pruning", "pruneToolResults", compaction.pruneToolResults ? "headTail" : "off");
    set("tool-result-pruning", "pruneWhen", "underPressure");
  }
  for (const size of ["pruneThresholdChars", "pruneHeadChars", "pruneTailChars"]) {
    if (Number.isInteger(compaction[size])) set("tool-result-pruning", size, compaction[size]);
  }
  return { values, dropped };
}

/** The presets a harness saved in the old shape could name, and the one it took when it named none. */
const OLD_PRESETS = ["deepseek", "kilo", "unsloth"];
const OLD_DEFAULT_PRESET = "deepseek";
const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

/**
 * A harness stored in the old shape (`preset`, `run`, `compaction`), in the new one: its old preset's values for
 * every option, with each old option it set at the engine option that does its job now (`runOptions`,
 * `compactionOptions`). A compaction chosen for each agent gives each agent the values that differ from the shared
 * ones, for the options that may differ per agent. An old option without an engine option is dropped.
 * @param {object} value  the stored harness
 * @param {{ groups: object[], presets: object[] } | null} registry  the option registry (harness-options.js); without
 *   one, only the old options' values are kept
 * @param {(featureId: string, optionId: string, value: unknown) => boolean} [accepts]  whether the engine takes a
 *   value; a value it does not take is left at the preset's
 * @returns {{ name: unknown, swarmIds: unknown, options: object, agentOptions: object }}  for normalizeHarness
 */
export function convertOldHarness(value, registry = null, accepts = () => true) {
  const preset = OLD_PRESETS.includes(value.preset) ? value.preset : OLD_DEFAULT_PRESET;
  const options = registry ? presetOptions(registry, preset) : {};
  const declared = (featureId, optionId) => (registry ? findOption(registry, featureId, optionId).option : { perAgent: true });
  const each = (values, take) => {
    for (const [featureId, byOption] of Object.entries(values)) {
      for (const [optionId, given] of Object.entries(byOption)) {
        const option = declared(featureId, optionId);
        if (option && accepts(featureId, optionId, given)) take(featureId, optionId, given, option);
      }
    }
  };
  const compaction = isObject(value.compaction) ? value.compaction : {};
  const all = isObject(compaction.all) ? compaction.all : {};
  each(runOptions(isObject(value.run) ? value.run : {}).values, (featureId, optionId, given) => ((options[featureId] ??= {})[optionId] = given));
  each(compactionOptions(all).values, (featureId, optionId, given) => ((options[featureId] ??= {})[optionId] = given));
  const agentOptions = {};
  if (compaction.scope === "perAgent" && isObject(compaction.agents)) {
    for (const [agentId, own] of Object.entries(compaction.agents)) {
      if (!isObject(own)) continue;
      each(compactionOptions({ ...all, ...own }).values, (featureId, optionId, given, option) => {
        if (option.perAgent && !sameValue(given, options[featureId]?.[optionId])) ((agentOptions[agentId] ??= {})[featureId] ??= {})[optionId] = given;
      });
    }
  }
  return { name: value.name, swarmIds: value.swarmIds, options, agentOptions };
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
 * What a saved harness asks of its workflow's model (the model a workflow's agents without one run on, web/server.mjs).
 * `agents`: the agents that run on it, those of its swarms without a model of their own, except the ones the harness's
 * own "Model for agents without one" (Subagents, `subagents.subagentModel`) serves when it is set: agents that never
 * start on launch, so only run as launched subagents. `needed`: whether the harness cannot start without it, because
 * agents start on launch and none of them has a model of its own, so no agent can lead.
 * @param {object} harness  the saved harness
 * @param {object[]} swarms  every saved swarm
 * @param {object[]} agents  every saved agent
 * @returns {{ agents: object[], needed: boolean }}
 */
export function workflowModelUse(harness, swarms, agents) {
  const harnessSwarms = harness.swarmIds.map((id) => swarms.find((swarm) => swarm.id === id)).filter(Boolean);
  const members = membersOf(harnessSwarms, agents);
  const starts = (agent) => harnessSwarms.some((swarm) => swarm.agents.some((member) => member.agentId === agent.id && member.startOnLaunch === true));
  const subagentModel = harness.options?.subagents?.subagentModel;
  const served = typeof subagentModel === "string" && subagentModel.trim() !== "";
  const starting = members.filter(starts);
  return {
    agents: members.filter((agent) => !agent.models.length && !(served && !starts(agent))),
    needed: starting.length > 0 && !starting.some((agent) => agent.models.length),
  };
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
 * @param {Record<string, { sampling?: Record<string, number>, reasoning?: string }>} [input.modelSettings]  the saved
 *   model settings, by model settings key: sampling, and how the model reasons as the user declared it
 * @param {Record<string, string | undefined>} [input.env]  where a provider's key comes from when none is saved
 * @param {Record<string, { env?: Record<string, string>, headers?: Record<string, string> }>} [input.mcpSecrets]  this
 *   harness's MCP servers' secrets, by server name; they go to the engine under `mcp:<name>`
 * @param {object | null} [input.workflowModel]  the model of the run's workflow (its options, web/server.mjs): every
 *   agent with no model of its own runs on it, but those the harness's own subagent model serves
 *   (`workflowModelUse`); an agent with models keeps them. Null leaves such an agent without one
 * @param {string | null} [input.memoryScope]  whose memory the swarms keep: the board a linked run works for. The
 *   engine keys a swarm's memory (and its other shared state) by the swarm's id, so with a scope each swarm's id in
 *   the definition carries it (`scopedSwarmId`), and the same team on two boards, or run by hand, remembers apart.
 *   Null keeps the saved swarm's id: the memory every run of the swarm shares
 * @returns {{ definition: object, secrets: Record<string, unknown>, notes: string[] }}
 */
export function harnessDefinition({ harness, swarms, agents, providers, prompts, toolIds, runnable = null, features = null, listings = {}, modelSettings = {}, env = {}, mcpSecrets = {}, workflowModel = null, memoryScope = null }) {
  const notes = [];
  const harnessSwarms = harness.swarmIds.map((id) => swarms.find((swarm) => swarm.id === id)).filter(Boolean);
  const members = membersOf(harnessSwarms, agents);
  const used = new Map();
  // The MCP servers the harness turns on, as the definition declares them; their secrets go apart.
  const mcpServers = (harness.mcpServers ?? []).filter((server) => server.enabled !== false);
  // The models for other jobs: each names one of the saved providers, which joins the definition's providers.
  const services = {};
  for (const [id, service] of Object.entries(harness.services ?? {})) {
    const provider = providers.find((item) => item.id === service.providerId);
    if (!provider) {
      notes.push(`The provider of the ${id} model ${service.modelId} no longer exists, so this harness has no ${id} model.`);
      continue;
    }
    used.set(provider.id, provider);
    services[id] = { providerId: provider.id, modelId: service.modelId, ...(Number.isInteger(service.dimensions) ? { dimensions: service.dimensions } : {}) };
  }

  const reached = new Set(workflowModel ? workflowModelUse(harness, swarms, agents).agents : []);
  const definitionAgents = members.map((agent) => {
    const models = [];
    const own = agent.models.length ? agent.models : reached.has(agent) ? [workflowModel] : [];
    for (const model of own) {
      const provider = providers.find((item) => item.id === model.providerId);
      if (!provider) {
        notes.push(`${agent.name}: the provider of ${model.name || model.modelId} no longer exists, so that model is left out.`);
        continue;
      }
      used.set(provider.id, provider);
      const listed = (listings[provider.id] ?? []).find((item) => item.id === model.modelId) ?? null;
      const vendor = model.vendor || listed?.vendor || "";
      const saved = modelSettings[modelSettingsKey(vendor, model.modelId)]?.sampling ?? null;
      const input = [...new Set((listed?.input ?? []).filter((kind) => kind === "text" || kind === "image"))];
      const efforts = effortsOf(provider, model.modelId, listed, declaredReasoning(modelSettings, vendor, model.modelId));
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
      .map((item) => promptText(item, prompts.get(item.path)).trim())
      .filter(Boolean)
      .join("\n\n");
    const servers = mcpServers.filter((server) => server.agentIds === null || server.agentIds.includes(agent.id)).map((server) => server.name);
    return { id: agent.id, name: agent.name, description: agent.description ?? "", toolDescription: agent.toolDescription ?? "", models, prompt, tools, ...(mcpServers.length ? { mcpServers: servers } : {}), ...(agent.launches ? { launches: agent.launches.filter((id) => members.some((member) => member.id === id)) } : {}) };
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
  for (const server of mcpServers) {
    const own = mcpSecrets[server.name];
    if (own && (Object.keys(own.env ?? {}).length || Object.keys(own.headers ?? {}).length)) secrets[`mcp:${server.name}`] = { env: { ...own.env }, headers: { ...own.headers } };
  }

  const definitionSwarms = harnessSwarms.map((swarm) => ({
    id: scopedSwarmId(swarm.id, memoryScope),
    name: swarm.name,
    agents: swarm.agents.filter((member) => members.some((agent) => agent.id === member.agentId)).map((member) => ({ agentId: member.agentId, startOnLaunch: member.startOnLaunch === true, ...(member.memory ? { memory: { ...member.memory } } : {}) })),
    switchModel: swarm.switchModel !== false,
    switchEffort: swarm.switchEffort !== false,
    subagents: { enabled: swarm.subagents?.enabled === true, agentIds: [...(swarm.subagents?.agentIds ?? [])], parallel: swarm.subagents?.parallel ?? 1, serial: swarm.subagents?.serial === undefined ? 4 : swarm.subagents.serial, stopOthers: swarm.subagents?.stopOthers === true },
    messaging: swarm.messaging !== false,
  }));

  const { options, agentOptions, dropped } = harnessOptions(harness, members, features);
  if (dropped.length) notes.push(`The engine has no option ${dropped.join(", ")}, so this harness's value${dropped.length > 1 ? "s are" : " is"} left out.`);

  const definition = {
    version: 1,
    name: harness.name,
    providers: definitionProviders,
    agents: definitionAgents,
    swarms: definitionSwarms,
    options,
    ...(Object.keys(agentOptions).length ? { agentOptions } : {}),
    ...(Object.keys(services).length ? { services } : {}),
    ...(mcpServers.length ? { mcpServers: mcpServers.map(definitionServer) } : {}),
  };
  return { definition, secrets, notes };
}

/** The longest id a definition gives a swarm (engine/definition/check.mjs). */
const MAX_SWARM_ID = 128;
const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

/** The hexadecimal digits of the hash a scoped swarm id ends with when its plain form does not fit. */
const SCOPE_HASH = 32;

/**
 * A swarm's id in a definition compiled for a memory scope: `<swarm id>.<scope>`. When the scope is not a safe short
 * name, or that id would pass the definition's limit, it is the swarm's id cut to fit, a dot, and a hash of both the
 * swarm's whole id and the scope, so it always fits and two swarms or two scopes never share it. Without a scope, the
 * swarm's own id.
 * @param {string} swarmId
 * @param {string | null} scope
 * @returns {string}
 */
export function scopedSwarmId(swarmId, scope) {
  if (typeof scope !== "string" || !scope) return swarmId;
  const plain = `${swarmId}.${scope}`;
  if (SAFE_ID.test(scope) && !scope.includes("..") && plain.length <= MAX_SWARM_ID) return plain;
  const hash = createHash("sha256").update(`${swarmId}\n${scope}`).digest("hex").slice(0, SCOPE_HASH);
  return `${swarmId.slice(0, MAX_SWARM_ID - SCOPE_HASH - 1)}.${hash}`;
}

/** An MCP server as a definition declares it (engine/definition/README.md, `mcpServers`). */
export function definitionServer(server) {
  const title = server.title ? { title: server.title } : {};
  if (server.transport === "http") return { name: server.name, ...title, transport: "http", url: server.url };
  return { name: server.name, ...title, transport: "stdio", command: server.command, args: [...server.args], ...(server.cwd ? { cwd: server.cwd } : {}) };
}

/**
 * The definition's options and agent options from a saved harness: its values, and the own values of the agents its
 * swarms run, for the options that may differ per agent. With the registry, an option it does not declare is left
 * out and named in `dropped`, as `<feature id> <option id>`.
 * @returns {{ options: object, agentOptions: object, dropped: string[] }}
 */
function harnessOptions(harness, members, features) {
  const dropped = new Set();
  const declared = (featureId, optionId) => {
    if (!features) return { perAgent: true };
    return features.find((feature) => feature.id === featureId)?.options?.find((option) => option.id === optionId) ?? null;
  };
  const keep = (values, onlyPerAgent) => {
    const kept = {};
    for (const [featureId, byOption] of Object.entries(values ?? {})) {
      for (const [optionId, value] of Object.entries(byOption ?? {})) {
        const option = declared(featureId, optionId);
        if (!option) dropped.add(`${featureId} ${optionId}`);
        else if (!onlyPerAgent || option.perAgent) (kept[featureId] ??= {})[optionId] = value;
      }
    }
    return kept;
  };
  const options = keep(harness.options, false);
  const agentOptions = {};
  for (const agent of members) {
    const own = keep(harness.agentOptions?.[agent.id], true);
    if (Object.keys(own).length) agentOptions[agent.id] = own;
  }
  return { options, agentOptions, dropped: [...dropped] };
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
