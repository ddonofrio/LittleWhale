// What a harness node of a workflow runs on DeepSeek Harness: the Cordis patch over the `sdk` profile, the child
// process's environment with the provider keys, and the lead agent's model route. Everything runs in Cordis: the
// patch mounts one agent preset per agent of the harness's swarms, with the agent's prompts as its persona and the
// DeepSeek Harness plugins behind the agent's tools, and sets the harness's options on the plugins that own them.
// See web/README.md, "Runs".
import { join } from "node:path";
import { CUSTOM, catalogEntry } from "../public/provider-catalog.js";
import { catalogChatModels as installedCatalog } from "./pi-ai-catalog.mjs";
import { compactionFor } from "../public/harness.js";
import { agentCodes, hasAccess } from "../public/swarm.js";

/** LittleWhale's own Cordis plugin that puts root agents on the lead agent's preset. */
const LEAD_PRESET_PLUGIN = new URL("./cordis/lead-preset.mjs", import.meta.url).href;
/** LittleWhale's own Cordis plugin for the harness options DeepSeek Harness lacks and the environment's boundary. */
const HARNESS_RULES_PLUGIN = new URL("./cordis/harness-rules.mjs", import.meta.url).href;
/** LittleWhale's own Cordis plugin for the swarm tools: memory, plans, models, and other agents' contexts. */
const SWARM_TOOLS_PLUGIN = new URL("./cordis/swarm-tools.mjs", import.meta.url).href;
/** LittleWhale's own Cordis plugin that compacts by dropping turns: the rolling and checkpoint strategies. */
const CONTEXT_RULES_PLUGIN = new URL("./cordis/context-rules.mjs", import.meta.url).href;
/** LittleWhale's Cordis plugin that shows what models are writing now and takes commands for any agent. */
const LIVE_PLUGIN = new URL("./cordis/live.mjs", import.meta.url).href;

/** LittleWhale's own swarm tools, by id, with what the swarm must let the agent do for it to have one. */
export const SWARM_TOOLS = {
  memory_read: (can) => can("episodic", "read"),
  memory_write: (can) => can("episodic", "write"),
  memory_delete: (can) => can("episodic", "write"),
  read_plans: (can) => can("plans", "read"),
  set_model: (can, swarm, agent) => swarm.switchModel && agent.models.length > 1,
  set_reasoning_effort: (can, swarm) => swarm.switchEffort,
  read_dialogue: (can) => can("dialogue", "read"),
  read_context: (can) => can("fullContext", "read"),
  write_context: (can) => can("fullContext", "write"),
  read_compacted_context: (can) => can("compactedContext", "read"),
  write_compacted_context: (can) => can("compactedContext", "write"),
  reset_context: (can) => can("fullContext", "write") || can("compactedContext", "write"),
};

/**
 * The route fields that let a catalog provider serve models its installed pi-ai catalog does not describe yet, such
 * as a provider's newest release. Such a route lists every model it serves, and names the wire protocol, which
 * applies to all of them; a route whose catalog models speak another protocol cannot, and is left as it is.
 */
function uncatalogedModels(provider, entry, models, catalogChatModels, notes) {
  const catalog = catalogChatModels(provider.kind);
  if (!catalog) return {};
  const missing = models.filter((id) => !catalog.has(id));
  if (!missing.length) return {};
  const api = WIRE[entry?.api];
  const others = models.filter((id) => catalog.has(id) && catalog.get(id) !== api);
  if (!api || others.length) {
    notes.push(`${provider.name}: DeepSeek Harness does not know ${missing.join(", ")} yet, and cannot serve it beside ${others.join(", ") || "this provider's catalog"}.`);
    return {};
  }
  return { api, models: models.map((id) => ({ id })) };
}

/** The pi-ai wire protocol of each protocol a LittleWhale provider can speak. */
const WIRE = { openai: "openai-completions", anthropic: "anthropic-messages", google: "google-generative-ai", azure: "azure-openai-responses" };

/**
 * Root rows of the `sdk` profile that give every agent a tool or a prompt. The patch turns them off so that each
 * agent's preset decides what its agent has, as DeepSeek Harness's Web profile does.
 */
const ROOT_TOOL_ROWS = [
  "tool-plugin-manager", "tool-bash", "tool-pwsh", "tool-jobs", "tool-fs", "tool-fs-search", "skill-filesystem", "tool-skill",
  "command-goal", "tool-goal", "plan-mode", "compaction-basic", "command-compact", "tool-result-pruner", "tool-subagent-control",
  "tool-subagent", "tool-subagent-fork", "workflow-ptc", "tool-workflow", "agent-instructions", "tool-todo", "tool-web",
  "tool-schedule", "tool-ask-user", "present", "tool-office", "skill-office", "action-cards", "tool-agent-team",
];

/**
 * The DeepSeek Harness capability behind each tool of the library, by the tool's id: the same tool of DeepSeek
 * Harness, Kilo Code, or Unsloth Studio maps to one capability. Tools that are not here have no runtime yet.
 */
const CAPABILITIES = {
  read: "read", browser_read_file: "read",
  write: "write",
  edit: "edit", edit_file: "edit", str_replace_editor: "edit", str_replace_based_edit_tool: "edit", browser_edit_file: "edit",
  apply_patch: "applyPatch",
  glob: "search", grep: "search",
  bash: "bash", terminal: "bash", pwsh: "bash",
  todo_write: "todo", todowrite: "todo",
  web_fetch: "webFetch", web_search: "webSearch", webfetch: "webFetch", websearch: "webSearch",
  subagent: "subagent", task: "subagent",
  send_message: "messaging", list_agents: "messaging", wait_agent: "messaging", interrupt_agent: "messaging",
  ...Object.fromEntries(Object.keys(SWARM_TOOLS).map((id) => [id, "swarm"])),
};

/** The capability of a tool library path such as "vendor/kilo/files/read.json"; null when none runs it. */
export function capabilityOf(toolPath, toolIds) {
  const id = toolIds.get(toolPath) ?? toolPath.split("/").pop().replace(/\.json$/, "").replaceAll("-", "_");
  return CAPABILITIES[id] ?? null;
}

/** Prompt text with every complete `{{…}}` group broken, since DeepSeek Harness reads those as variables. */
export function literalPrompt(text) {
  return text.replaceAll("{{", "{​{");
}

/** The route name a provider takes in the patch: its catalog id, or one of its own for a custom provider. */
export function routeName(provider) {
  return provider.kind === CUSTOM ? `lw-${provider.id.slice(0, 8)}` : provider.kind;
}

/**
 * Build what a harness node runs with.
 * @param {object} input
 * @param {object} input.harness     the harness (web/public/harness.js)
 * @param {object[]} input.swarms    every saved swarm
 * @param {object[]} input.agents    every saved agent
 * @param {object[]} input.providers every saved provider, with its API key
 * @param {Map<string, string>} input.prompts  prompt library path -> text
 * @param {Map<string, string>} input.toolIds  tool library path -> the tool's id
 * @param {string} input.root        the environment's folder, the only place the agents may read and write
 * @param {Map<string, {description: string, parameters: object[]}>} [input.toolSpecs]  LittleWhale's swarm tools
 *   by id: the description prompt's text and the parameters
 * @param {string | null} [input.liveDir]  where the node's live output and command inbox go; none when null
 * @param {string} [input.stateDir]  where the node's agents leave their conversations and handed contexts
 * @param {string} [input.memoryDir] where each swarm's episodic memory is kept, one file per swarm
 * @returns {{ rows: object[], env: Record<string, string>, route: {provider: string, model: string, effort: string | null} | null,
 *   lead: object | null, presets: {lead: string, presets: Record<string, {agentId: string, name: string, compaction: object}>},
 *   notes: string[] }}  `presets` says which LittleWhale agent each preset is and how it compacts
 */
export function buildPatch({ harness, swarms, agents, providers, prompts, toolIds, root, toolSpecs = new Map(), stateDir = root, memoryDir = root, liveDir = null, catalogChatModels = installedCatalog }) {
  const notes = [];
  const harnessSwarms = harness.swarmIds.map((id) => swarms.find((swarm) => swarm.id === id)).filter(Boolean);
  const members = [];
  for (const swarm of harnessSwarms) {
    for (const member of swarm.agents) {
      const agent = agents.find((item) => item.id === member.agentId);
      if (agent && !members.some((known) => known.agent.id === agent.id)) members.push({ agent, swarm, member });
    }
  }
  const codes = agentCodes(members.map((member) => member.agent));
  const leadMember = members.find((member) => member.member.startOnLaunch && member.agent.models.length) ?? members.find((member) => member.agent.models.length);
  if (!leadMember) return { rows: [], env: {}, route: null, lead: null, notes: ["No agent of this harness's swarms has a model."] };

  // Provider routes: one per provider the agents use, with the key passed through the environment.
  const env = {};
  const routes = {};
  const usedProviders = new Map();
  for (const { agent } of members) {
    for (const model of agent.models) {
      const provider = providers.find((item) => item.id === model.providerId);
      if (!provider) continue;
      const entry = usedProviders.get(provider.id) ?? { provider, models: new Set() };
      entry.models.add(model.modelId);
      usedProviders.set(provider.id, entry);
    }
  }
  let keyNumber = 0;
  for (const { provider, models } of usedProviders.values()) {
    const entry = catalogEntry(provider.kind);
    const route = {};
    // A custom provider without a key is a local server that needs none; DeepSeek Harness still asks for one.
    const key = provider.apiKey || (entry?.keyEnv && process.env[entry.keyEnv]) || (provider.kind === CUSTOM ? "none" : "");
    if (key) {
      const name = `LITTLEWHALE_KEY_${++keyNumber}`;
      env[name] = key;
      route.apiKeyEnv = name;
    }
    if (provider.kind === CUSTOM) {
      route.displayName = provider.name;
      route.api = WIRE[provider.api] ?? WIRE.openai;
      route.baseURL = provider.baseURL;
      route.models = [...models].map((id) => ({ id }));
    } else {
      if (provider.baseURL) route.baseURL = provider.baseURL;
      Object.assign(route, uncatalogedModels(provider, entry, [...models], catalogChatModels, notes));
    }
    if (harness.run.modelRetries !== undefined) route.retryPolicy = { mode: "normal", maxRetries: harness.run.modelRetries ?? 1000 };
    routes[routeName(provider)] = route;
  }

  const presetId = (agent) => `lw-${codes.get(agent.id)}`;
  // Which LittleWhale agent each preset is and how it compacts, for the run's statistics.
  const presetInfo = {};
  const presets = members.map(({ agent, swarm }) => {
    const capabilities = new Set(agent.tools.map((path) => capabilityOf(path, toolIds)).filter(Boolean));
    const unknownTools = agent.tools.filter((path) => !capabilityOf(path, toolIds));
    if (unknownTools.length) notes.push(`${agent.name}: no runtime yet for ${unknownTools.map((path) => path.split("/").pop().replace(/\.json$/, "")).join(", ")}.`);
    const prompt = agent.prompts
      .map((item) => (item.text ?? prompts.get(item.path) ?? "").trim())
      .filter(Boolean)
      .join("\n\n");
    const compaction = compactionFor(harness, agent.id);
    presetInfo[presetId(agent)] = { agentId: agent.id, name: agent.name, compaction: { auto: compaction.auto === true, strategy: compaction.strategy, thresholdPercent: compaction.thresholdPercent } };
    // The `sdk` profile already gives every agent the time context.
    const plugins = [{ id: "persona", name: "@deepseek-ai/dsh-persona", config: { prefix: literalPrompt(prompt || `You are ${agent.name}.`) } }];
    const fs = { read: capabilities.has("read"), readImage: capabilities.has("read"), write: capabilities.has("write"), edit: capabilities.has("edit"), applyPatch: capabilities.has("applyPatch") };
    if (Object.values(fs).some(Boolean)) plugins.push({ id: "tool-fs", name: "@deepseek-ai/dsh-tool-fs", config: fs });
    if (capabilities.has("search")) plugins.push({ id: "tool-fs-search", name: "@deepseek-ai/dsh-tool-fs-search", config: { sampleOverCapGlobResults: false } });
    if (capabilities.has("bash")) {
      plugins.push({ id: "tool-bash", name: "@deepseek-ai/dsh-tool-bash", disabled: process.platform === "win32" });
      plugins.push({ id: "tool-pwsh", name: "@deepseek-ai/dsh-tool-pwsh", disabled: process.platform !== "win32" });
      plugins.push({ id: "tool-jobs", name: "@deepseek-ai/dsh-tool-jobs" });
    }
    if (capabilities.has("todo")) plugins.push({ id: "tool-todo", name: "@deepseek-ai/dsh-tool-todo", config: { allowParallelInProgress: true } });
    if (capabilities.has("webFetch") || capabilities.has("webSearch")) {
      plugins.push({ id: "tool-web", name: "@deepseek-ai/dsh-tool-web", config: { fetch: capabilities.has("webFetch"), search: capabilities.has("webSearch") } });
    }
    // Compaction, as the harness sets it for this agent.
    const dropsTurns = compaction.strategy === "rolling" || compaction.strategy === "checkpoint";
    if (dropsTurns && compaction.auto) {
      plugins.push({
        id: "littlewhale-context-rules",
        name: CONTEXT_RULES_PLUGIN,
        config: {
          strategy: compaction.strategy,
          thresholdPercent: compaction.thresholdPercent,
          headroomPercent: compaction.headroomPercent ?? 0,
          tailTurns: compaction.tailTurns ?? null,
          reservedTokens: compaction.reservedTokens ?? null,
        },
      });
    }
    const compactionRows = [
      {
        id: "compaction-basic",
        name: "@deepseek-ai/dsh-compaction-basic",
        config: {
          // Dropping turns is LittleWhale's own plugin; DeepSeek Harness's still summarizes on a context overflow.
          auto: compaction.auto && dropsTurns === false,
          thresholdRatio: compaction.thresholdPercent / 100,
          retainRatio: compaction.retainPercent / 100,
          ...(compaction.summaryMaxTokens ? { maxTokens: compaction.summaryMaxTokens } : {}),
          ...(Number.isInteger(compaction.compactionRetries) ? { compactionRetries: compaction.compactionRetries } : {}),
          ...(Number.isInteger(compaction.overflowRetries) ? { maxOverflowRetries: compaction.overflowRetries } : {}),
        },
      },
      { id: "command-compact", name: "@deepseek-ai/dsh-command-compact" },
    ];
    if (compaction.pruneToolResults) {
      compactionRows.push({
        id: "tool-result-pruner",
        name: "@deepseek-ai/dsh-compaction-tool-result-pruner",
        config: { thresholdChars: compaction.pruneThresholdChars, headChars: compaction.pruneHeadChars, tailChars: compaction.pruneTailChars },
      });
    }
    plugins.push({ id: "compaction", name: "cordis:group", group: true, isolate: { compaction: true, toolResultPruner: true }, config: compactionRows });

    // Delegation: the swarm's launchable agents, as presets the launch tool offers; messaging between agents.
    const delegation = [];
    const launchable = swarm.subagents.enabled ? swarm.subagents.agentIds.map((id) => members.find((item) => item.agent.id === id)?.agent).filter(Boolean) : [];
    if (launchable.length && capabilities.has("subagent")) {
      delegation.push({
        id: "tool-subagent",
        name: "@deepseek-ai/dsh-tool-subagent",
        config: {
          provider: "spawn",
          toolName: "subagent",
          allowedAgentPresets: launchable.map(presetId),
          agentPreset: presetId(launchable[0]),
          ...(Number.isInteger(harness.run.maxDepth) ? { maxDepth: harness.run.maxDepth } : {}),
        },
      });
    }
    if ((swarm.messaging && capabilities.has("messaging")) || delegation.length) {
      delegation.push({ id: "tool-subagent-control", name: "@deepseek-ai/dsh-tool-subagent-control", config: { interrupt: swarm.subagents.stopOthers || delegation.length > 0 } });
    }
    if (delegation.length) plugins.push({ id: "delegation", name: "cordis:group", group: true, isolate: { workflowEngine: true }, config: delegation });

    // LittleWhale's swarm tools the agent has and the swarm lets it use; every agent hears of the memory it may read.
    const can = (type, operation) => hasAccess(swarm, agent.id, type, operation);
    const ownTools = agent.tools
      .map((path) => toolIds.get(path) ?? path.split("/").pop().replace(/\.json$/, "").replaceAll("-", "_"))
      .filter((id) => SWARM_TOOLS[id]?.(can, swarm, agent) && toolSpecs.has(id));
    plugins.push({
      id: "littlewhale-swarm-tools",
      name: SWARM_TOOLS_PLUGIN,
      config: {
        tools: [...new Set(ownTools)],
        specs: Object.fromEntries([...new Set(ownTools)].map((id) => [id, toolSpecs.get(id)])),
        memoryFile: join(memoryDir, `${swarm.id}.json`),
        notices: can("episodic", "read"),
        stateDir,
        models: modelChoices(agent, providers),
      },
    });

    return {
      id: `preset-${presetId(agent)}`,
      name: "@deepseek-ai/dsh-agent-preset",
      config: { id: presetId(agent), name: agent.name, description: agent.toolDescription || agent.description || agent.name, plugins },
    };
  });

  const parallel = Math.max(1, ...harnessSwarms.map((swarm) => (swarm.subagents.enabled ? swarm.subagents.parallel : 1)));
  const rows = [
    ...ROOT_TOOL_ROWS.map((id) => ({ id, disabled: true })),
    { id: "llm-pi-ai", config: { providers: routes } },
    { id: "system-prompt", config: { personaPrefix: "", includeHarnessIdentity: false } },
    { id: "subagent", config: { maxActiveSubagents: parallel, ...(Number.isInteger(harness.run.maxDepth) ? { maxDepth: harness.run.maxDepth } : {}) } },
    ...(harness.run.maxParallelToolCalls ? [{ id: "agent-loop", config: { maxParallelToolCalls: harness.run.maxParallelToolCalls, agents: [] } }] : []),
    ...(harness.run.repeatAction === "remind" || harness.run.repeatAction === "ask"
      ? [{ id: "repeat-tool-reminder", config: { thresholds: [harness.run.repeatLimit] } }]
      : [{ id: "repeat-tool-reminder", disabled: true }]),
    {
      insert: [
        { id: "agent-preset-registry", name: "@deepseek-ai/dsh-agent-preset-registry", config: { default: presetId(leadMember.agent) } },
        ...presets,
        { id: "littlewhale-lead-preset", name: LEAD_PRESET_PLUGIN, config: { preset: presetId(leadMember.agent) } },
        ...(liveDir ? [{ id: "littlewhale-live", name: LIVE_PLUGIN, config: { folder: liveDir } }] : []),
        {
          id: "littlewhale-harness-rules",
          name: HARNESS_RULES_PLUGIN,
          config: {
            root,
            toolTimeoutMs: harness.run.toolTimeout ? harness.run.toolTimeout * 1000 : null,
            maxToolCalls: harness.run.maxToolCallsPerMessage,
            maxSteps: harness.run.maxSteps,
            repeatAction: harness.run.repeatAction,
            repeatLimit: harness.run.repeatLimit,
            outputMaxLines: harness.run.toolOutputMaxLines,
            outputMaxBytes: harness.run.toolOutputMaxBytes,
            healToolCalls: harness.run.healToolCalls === true,
            nudgeToolCalls: harness.run.nudgeToolCalls === true,
          },
        },
      ],
    },
  ];

  const model = leadMember.agent.models[0];
  const provider = providers.find((item) => item.id === model.providerId);
  const presetsNote = { lead: presetId(leadMember.agent), presets: presetInfo };
  if (!provider) return { rows, env, route: null, lead: leadMember.agent, presets: presetsNote, notes: [...notes, `${leadMember.agent.name}'s provider no longer exists.`] };
  return { rows, env, route: { provider: routeName(provider), model: model.modelId, effort: model.effort === "none" ? "off" : model.effort }, lead: leadMember.agent, presets: presetsNote, notes };
}

/** An agent's models as set_model offers them: ids unique among the agent's models, with their route. */
export function modelChoices(agent, providers) {
  const choices = [];
  for (const model of agent.models) {
    const provider = providers.find((item) => item.id === model.providerId);
    if (!provider) continue;
    const taken = choices.some((choice) => choice.model === model.modelId);
    choices.push({
      id: taken ? `${model.modelId}@${routeName(provider)}` : model.modelId,
      name: model.name ?? model.modelId,
      providerName: provider.name ?? provider.kind,
      provider: routeName(provider),
      model: model.modelId,
      effort: model.effort === "none" ? "off" : (model.effort ?? null),
    });
  }
  return choices;
}
