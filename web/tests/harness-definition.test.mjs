// A saved harness, its swarms, agents, and providers become an engine definition and its secrets.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { checkDefinition } from "../../engine/definition/check.mjs";
import { features } from "../../engine/features/index.mjs";
import { families } from "../../engine/tools/index.mjs";
import { PRESETS, presetValues } from "../../engine/definition/presets.mjs";
import { groupOf } from "../../engine/features/index.mjs";
import { compactionOf, compactionOptions, convertOldHarness, effortsOf, harnessDefinition, leadAgentId, modelSettingsKey, runOptions, samplingOf, scopedSwarmId, workflowModelUse } from "../harness-definition.mjs";
import { normalizeHarness } from "../public/harness.js";
import { completeOptions, optionRegistry } from "../public/harness-options.js";
import { normalizeSwarm } from "../public/swarm.js";
import { readTool } from "../tool-library.mjs";

const OPENROUTER = { id: "11111111-1111-4111-8111-111111111111", kind: "openrouter", name: "OpenRouter", baseURL: "", apiKey: "sk-or" };
const LOCAL = { id: "22222222-2222-4222-8222-222222222222", kind: "custom", name: "Local", baseURL: "http://127.0.0.1:1234/v1", apiKey: "", api: "openai" };
const CODER = {
  id: "33333333-3333-4333-8333-333333333333",
  name: "Coder",
  description: "Writes code.",
  toolDescription: "Give it a change to make.",
  models: [
    { providerId: OPENROUTER.id, modelId: "qwen/qwen3-8b", name: "Qwen3 8B", vendor: "Qwen", effort: "low" },
    { providerId: LOCAL.id, modelId: "local-model", name: "local-model", vendor: "Other", effort: null },
  ],
  prompts: [{ path: "littlewhale/agents/coder.md" }, { text: "  Keep it short.  " }],
  tools: ["vendor/deepseek-harness/files/read.json", "vendor/deepseek-harness/files/write.json", "test/made-up/no-family-tool.json"],
};
const HELPER = { id: "44444444-4444-4444-8444-444444444444", name: "Helper", description: "", toolDescription: "", models: [{ providerId: OPENROUTER.id, modelId: "qwen/qwen3-8b", vendor: "Qwen", effort: null }], prompts: [], tools: [] };
const SWARM = { id: "55555555-5555-4555-8555-555555555555", ...normalizeSwarm({ name: "Pair", agents: [{ agentId: CODER.id, startOnLaunch: true }, { agentId: HELPER.id }], subagents: { enabled: true, agentIds: [HELPER.id] } }, new Set([CODER.id, HELPER.id])), builtin: true };
const PROMPTS = new Map([["littlewhale/agents/coder.md", "You write code."]]);
const TOOL_IDS = new Map([
  ["vendor/deepseek-harness/files/read.json", "read"],
  ["vendor/deepseek-harness/files/write.json", "write"],
  ["test/made-up/no-family-tool.json", "no_family_tool"],
]);
const RUNNABLE = new Set(families.flatMap((family) => family.tools.map((tool) => tool.id)));
const REGISTRY = features.map((feature) => ({ id: feature.id, options: feature.options }));
const FORM_REGISTRY = optionRegistry(
  features.map((feature) => ({ id: feature.id, group: groupOf(feature.id), title: feature.title, summary: feature.summary, options: feature.options })),
  PRESETS.map((preset) => ({ ...preset, values: presetValues(features, preset.id) })),
);

/** A saved harness running SWARM, with every value LittleWhale's but those given. */
const saved = ({ options = {}, agentOptions = {}, ...rest } = {}) => ({ id: "h", ...normalizeHarness({ name: "Main", swarmIds: [SWARM.id], options: completeOptions(FORM_REGISTRY, options), agentOptions, ...rest }) });
const build = (harness, more = {}) =>
  harnessDefinition({ harness: saved(harness), swarms: [SWARM], agents: [CODER, HELPER], providers: [OPENROUTER, LOCAL], prompts: PROMPTS, toolIds: TOOL_IDS, runnable: RUNNABLE, features: REGISTRY, ...more });

test("a saved harness becomes a definition the engine accepts", () => {
  const { definition } = build({});
  const checked = checkDefinition(definition, { features, families });
  assert.deepEqual(checked.problems, []);
  assert.equal(definition.preset, undefined, "a harness holds every value, so it names no preset");
  assert.deepEqual(checked.definition.options, presetValues(features, "littlewhale"));
  assert.deepEqual(definition.agents.map((agent) => agent.id), [CODER.id, HELPER.id]);
  assert.deepEqual(definition.swarms[0].agents.map((member) => [member.agentId, member.startOnLaunch]), [[CODER.id, true], [HELPER.id, false]]);
  assert.deepEqual(definition.swarms[0].subagents.agentIds, [HELPER.id]);
});

test("a swarm with no launch limit in all reaches the engine as null, and one with a number as that number", () => {
  const free = { ...SWARM, subagents: { ...SWARM.subagents, serial: null } };
  const { definition } = build({}, { swarms: [free] });
  assert.equal(definition.swarms[0].subagents.serial, null);
  assert.deepEqual(checkDefinition(definition, { features, families }).problems, []);
  assert.equal(build({}).definition.swarms[0].subagents.serial, SWARM.subagents.serial);
});

test("the agents an agent may launch reach the engine, but for those that are not in the harness; with none named the engine is told nothing", () => {
  const launches = (value) => build({}, { agents: [{ ...CODER, ...value }, HELPER] }).definition;
  const some = launches({ launches: [HELPER.id, "66666666-6666-4666-8666-666666666666"] });
  assert.deepEqual(some.agents[0].launches, [HELPER.id]);
  assert.deepEqual(checkDefinition(some, { features, families }).problems, []);
  assert.ok(!Object.hasOwn(launches({}).agents[0], "launches"));
});

test("an agent's prompts are joined into its prompt, and its tools become tool ids", () => {
  const coder = build({}).definition.agents[0];
  assert.equal(coder.prompt, "You write code.\n\nKeep it short.");
  assert.deepEqual(coder.tools, ["read", "write"]);
  assert.equal(coder.toolDescription, "Give it a change to make.");
});

test("a library prompt named with a section gives the agent only that section", () => {
  const pair = "## Lead\n\nYou lead.\n\n## Lead rules\n\n1. Plan.\n\n## Coder\n\nYou code.";
  const lead = { ...HELPER, prompts: [{ path: "vendor/pair.md", section: "Lead" }, { path: "vendor/pair.md", section: "Lead rules" }] };
  const { definition } = build({}, { agents: [CODER, lead], prompts: new Map([...PROMPTS, ["vendor/pair.md", pair]]) });
  assert.equal(definition.agents[1].prompt, "You lead.\n\n1. Plan.");
});

test("an agent without a prompt reaches the engine with an empty one, which the harness fills", () => {
  const { definition } = build({});
  assert.equal(definition.agents[1].prompt, "");
});

test("a tool the engine does not run is left out and named", () => {
  const { notes } = build({});
  assert.ok(notes.includes("Coder: the engine does not run no_family_tool yet, so it is left out."));
});

test("a model carries its provider, id, effort, sampling, and what its provider's listing says", () => {
  const listings = { [OPENROUTER.id]: [{ id: "qwen/qwen3-8b", name: "Qwen: Qwen3 8B", contextWindow: 40960, maxOutput: 8192, input: ["text", "image", "file"] }] };
  const saved = { [modelSettingsKey("Qwen", "qwen/qwen3-8b")]: { sampling: { temperature: 0.3 } } };
  const [first, second] = build({}, { listings, modelSettings: saved }).definition.agents[0].models;
  assert.deepEqual(first, { providerId: OPENROUTER.id, modelId: "qwen/qwen3-8b", name: "Qwen: Qwen3 8B", contextWindow: 40960, maxOutput: 8192, input: ["text", "image"], effort: "low", sampling: { ...samplingOf("qwen/qwen3-8b"), temperature: 0.3 } });
  assert.equal(second.effort, undefined);
  assert.equal(second.contextWindow, undefined);
});

test("a model carries the reasoning levels it offers at its provider, when it takes levels", () => {
  assert.deepEqual(effortsOf({ kind: "openai" }, "gpt-5.1"), ["none", "low", "medium", "high"]);
  assert.equal(effortsOf(LOCAL, "local-model"), null);
  const built = build({}, { providers: [{ ...OPENROUTER, kind: "openai" }, LOCAL], agents: [{ ...CODER, models: [{ providerId: OPENROUTER.id, modelId: "gpt-5.1", vendor: "OpenAI", effort: "low" }] }, HELPER] });
  assert.deepEqual(built.definition.agents[0].models[0].efforts, ["none", "low", "medium", "high"]);
  assert.deepEqual(checkDefinition(built.definition, { features, families }).problems, []);
});

test("a model the user declares to take an effort carries Off, Low, Medium and High, and one declared not to reason none", () => {
  const agent = (modelId, vendor, effort) => ({ ...CODER, models: [{ providerId: LOCAL.id, modelId, vendor, effort }] });
  const declared = { [modelSettingsKey("Invented", "invented-model")]: { reasoning: "effort" } };
  const built = build({}, { agents: [agent("invented-model", "Invented", "high"), HELPER], modelSettings: declared });
  const [model] = built.definition.agents[0].models;
  assert.deepEqual([model.effort, model.efforts], ["high", ["none", "low", "medium", "high"]]);
  assert.deepEqual(checkDefinition(built.definition, { features, families }).problems, []);
  // The same model with nothing declared takes no level, as before.
  assert.equal(build({}, { agents: [agent("invented-model", "Invented", null), HELPER] }).definition.agents[0].models[0].efforts, undefined);
  const silenced = { [modelSettingsKey("OpenAI", "gpt-5.1")]: { reasoning: "none" } };
  const known = build({}, { providers: [{ ...OPENROUTER, kind: "openai" }, LOCAL], agents: [{ ...CODER, models: [{ providerId: OPENROUTER.id, modelId: "gpt-5.1", vendor: "OpenAI", effort: null }] }, HELPER], modelSettings: silenced });
  assert.equal(known.definition.agents[0].models[0].efforts, undefined);
});

test("Unsloth's sampling is sent in the definition's names, without a top K of no limit", () => {
  const sampling = samplingOf("qwen3-8b", { top_k: -1, min_p: 0.05, temperature: 0.4 });
  assert.equal(sampling.topK, undefined);
  assert.equal(sampling.minP, 0.05);
  assert.equal(sampling.temperature, 0.4);
  for (const key of Object.keys(samplingOf("qwen3-8b"))) assert.ok(["temperature", "topP", "topK", "minP", "presencePenalty"].includes(key));
});

test("a model Unsloth has no recommendation for is sent only what was saved for it, so its provider keeps its own", () => {
  assert.deepEqual(samplingOf("plain-model"), {});
  assert.deepEqual(samplingOf("plain-model", { temperature: 0.4 }), { temperature: 0.4 });
  const agents = [{ ...CODER, models: [{ providerId: OPENROUTER.id, modelId: "plain-model", vendor: "" }] }, HELPER];
  const built = build({}, { providers: [{ ...OPENROUTER, kind: "openai" }, LOCAL], agents });
  assert.deepEqual(built.definition.agents[0].models[0].sampling, {});
});

test("providers go without keys; keys go in secrets, from the saved key or the provider's variable", () => {
  const saved = build({});
  assert.deepEqual(saved.definition.providers, [
    { id: OPENROUTER.id, kind: "openrouter", api: "openai", baseURL: "https://openrouter.ai/api/v1" },
    { id: LOCAL.id, kind: "custom", api: "openai", baseURL: "http://127.0.0.1:1234/v1" },
  ]);
  assert.deepEqual(saved.secrets, { [OPENROUTER.id]: "sk-or" });
  const fromEnv = build({}, { providers: [{ ...OPENROUTER, apiKey: "" }, LOCAL], env: { OPENROUTER_API_KEY: "sk-env" } });
  assert.deepEqual(fromEnv.secrets, { [OPENROUTER.id]: "sk-env" });
  // A key starts a word; the feature "task-chronometer" only holds the same letters.
  assert.doesNotMatch(JSON.stringify(fromEnv.definition), /\bsk-/);
});

test("each old run option goes to the engine option that does its job now", () => {
  assert.deepEqual(
    runOptions({ maxSteps: 40, maxToolCallsPerMessage: 30, maxParallelToolCalls: 3, toolTimeout: 60, modelRetries: null, repeatAction: "skip", repeatLimit: 4, healToolCalls: true, nudgeToolCalls: false, toolOutputMaxLines: 100, toolOutputMaxBytes: 2048, maxDepth: 2 }).values,
    {
      "step-limit": { maxSteps: 30 },
      "tool-call-parallelism": { maxParallelToolCalls: 3 },
      "tool-call-timeout": { toolTimeout: 60 },
      "model-request-retry": { modelRetries: null },
      "repeated-calls": { repeatAction: "skip", repeatThresholds: [{ count: 4 }] },
      "text-tool-calls": { textToolCalls: true },
      nudges: { actNudge: false },
      "tool-result-limits": { toolResultMaxLines: 100, toolResultMaxSize: 2048, toolResultSizeUnit: "bytes" },
      subagents: { maxDepth: 2 },
    },
  );
  assert.deepEqual(runOptions({ repeatAction: "off", maxSteps: null, maxToolCallsPerMessage: null, toolOutputMaxLines: null }).values, { "step-limit": { maxSteps: null }, "repeated-calls": { repeatDetection: "off" } });
});

test("each old compaction option goes to its engine option, pruning to tool-result pruning under pressure", () => {
  const mapped = compactionOptions({ auto: true, strategy: "rolling", thresholdPercent: 70, retainPercent: 20, headroomPercent: 25, tailTurns: 2, reservedTokens: 20000, summaryMaxTokens: 100, compactionRetries: 12, overflowRetries: 2, pruneToolResults: true, pruneThresholdChars: 6000, pruneHeadChars: 2000, pruneTailChars: 800 });
  assert.deepEqual(mapped.values, {
    "compaction-triggers": { autoCompact: true, thresholdPercent: 70, overflowRetries: 2 },
    "compaction-strategy": { compactionStrategy: "rolling" },
    "verbatim-tail": { retainPercent: 20, tailTurns: 2 },
    "rolling-drop": { headroomPercent: 25 },
    "token-budget": { reserveMaxTokens: 20000 },
    "summary-compaction": { summaryMaxTokens: 256 },
    "compaction-limits-and-refusals": { compactionAttempts: 10 },
    "tool-result-pruning": { pruneToolResults: "headTail", pruneWhen: "underPressure", pruneThresholdChars: 6000, pruneHeadChars: 2000, pruneTailChars: 800 },
  });
  assert.deepEqual(mapped.dropped, []);
  assert.deepEqual(compactionOptions({ pruneToolResults: false }).values, { "tool-result-pruning": { pruneToolResults: "off", pruneWhen: "underPressure" } });
});

test("an old harness becomes its old preset's values, with each old option at the engine option that does its job", () => {
  const old = { name: "Kilo-like", preset: "kilo", swarmIds: [SWARM.id], run: { maxSteps: 30, repeatAction: "skip", healToolCalls: true }, compaction: { scope: "all", all: { thresholdPercent: 60, pruneToolResults: true }, agents: {} } };
  const converted = convertOldHarness(old, FORM_REGISTRY);
  const expected = presetValues(features, "kilo");
  expected["step-limit"].maxSteps = 30;
  expected["repeated-calls"].repeatAction = "skip";
  expected["text-tool-calls"].textToolCalls = true;
  expected["compaction-triggers"].thresholdPercent = 60;
  expected["tool-result-pruning"].pruneToolResults = "headTail";
  expected["tool-result-pruning"].pruneWhen = "underPressure";
  assert.deepEqual(converted, { name: "Kilo-like", swarmIds: [SWARM.id], options: expected, agentOptions: {} });
  assert.deepEqual(checkDefinition({ version: 1, options: converted.options }, { features, families }).problems.filter((problem) => problem.path.startsWith("options")), []);
});

test("an old harness without a preset was DeepSeek Harness's", () => {
  assert.deepEqual(convertOldHarness({ name: "Plain", swarmIds: [], run: {} }, FORM_REGISTRY).options, presetValues(features, "deepseek"));
});

test("an old compaction chosen for each agent gives each agent the values that differ from the shared ones", () => {
  const old = { preset: "deepseek", swarmIds: [], compaction: { scope: "perAgent", all: { strategy: "summary", thresholdPercent: 70 }, agents: { [HELPER.id]: { strategy: "checkpoint", thresholdPercent: 70 }, [CODER.id]: { strategy: "summary" } } } };
  const converted = convertOldHarness(old, FORM_REGISTRY);
  assert.equal(converted.options["compaction-strategy"].compactionStrategy, "summary");
  assert.deepEqual(converted.agentOptions, { [HELPER.id]: { "compaction-strategy": { compactionStrategy: "checkpoint" } } });
  // Old-shape values the engine does not take stay at the preset's; without the registry only the old options are kept.
  const refused = convertOldHarness({ preset: "kilo", run: { maxParallelToolCalls: 3 } }, FORM_REGISTRY, (featureId) => featureId !== "tool-call-parallelism");
  assert.deepEqual(refused.options["tool-call-parallelism"], presetValues(features, "kilo")["tool-call-parallelism"]);
  assert.deepEqual(convertOldHarness({ run: { maxParallelToolCalls: 3 } }).options, { "tool-call-parallelism": { maxParallelToolCalls: 3 } });
});

test("agents' own values go to the definition for the agents its swarms run, and only options that may differ", () => {
  const stranger = "66666666-6666-4666-8666-666666666666";
  const agentOptions = {
    [HELPER.id]: { "compaction-strategy": { compactionStrategy: "checkpoint" }, "compaction-triggers": { thresholdPercent: 60 } },
    [stranger]: { "compaction-strategy": { compactionStrategy: "rolling" } },
  };
  const { definition } = build({ options: { "compaction-strategy": { compactionStrategy: "summary" } }, agentOptions });
  assert.deepEqual(Object.keys(definition.agentOptions), [HELPER.id]);
  assert.deepEqual(definition.agentOptions[HELPER.id]["compaction-strategy"], { compactionStrategy: "checkpoint" });
  const checked = checkDefinition(definition, { features, families });
  assert.deepEqual(checked.problems, []);
  assert.deepEqual(compactionOf(checked.definition, HELPER.id), { auto: true, strategy: "checkpoint", thresholdPercent: 60 });
  assert.equal(compactionOf(checked.definition, CODER.id).strategy, "summary");
});

test("an option the engine does not declare is left out and named", () => {
  const { definition, notes } = build({}, { features: REGISTRY.filter((feature) => feature.id !== "nudges") });
  assert.equal(definition.options.nudges, undefined);
  assert.ok(notes.some((note) => note.includes("nudges actNudge")));
});

test("a model whose provider is gone is left out and named", () => {
  const { definition, notes } = build({}, { providers: [OPENROUTER] });
  assert.deepEqual(definition.agents[0].models.map((model) => model.modelId), ["qwen/qwen3-8b"]);
  assert.ok(notes.some((note) => note.startsWith("Coder: the provider of local-model")));
});

test("the predefined Workflow Wizard, given a model, is a definition the engine runs whole", async () => {
  const read = async (path) => JSON.parse(await readFile(new URL(`../../${path}`, import.meta.url), "utf8"));
  const [agent, swarm, harness] = await Promise.all(["agents", "swarms", "harnesses"].map((kind) => read(`${kind}/littlewhale/workflow-wizard/workflow-wizard.json`)));
  const toolIds = new Map(await Promise.all(agent.tools.map(async (path) => [path, (await readTool(path)).id])));
  const wizard = { ...agent, models: [{ providerId: LOCAL.id, modelId: "local-model", vendor: "Other", effort: null }] };
  const built = harnessDefinition({ harness: { ...harness, ...normalizeHarness(harness) }, swarms: [{ ...swarm, ...normalizeSwarm(swarm, new Set([agent.id])) }], agents: [wizard], providers: [LOCAL], prompts: new Map([[agent.prompts[0].path, "You build workflows."]]), toolIds, runnable: RUNNABLE, features: REGISTRY });
  assert.deepEqual(checkDefinition(built.definition, { features, families }).problems, []);
  assert.deepEqual(built.definition.agents[0].tools.length, agent.tools.length);
  assert.deepEqual(built.notes, []);
});

test("a harness's models for other jobs and MCP servers go into the definition, the servers' secrets beside the keys", () => {
  const harness = saved({
    services: { embeddings: { providerId: LOCAL.id, modelId: "bge", dimensions: 384 }, image: { providerId: "99999999-9999-4999-8999-999999999999", modelId: "gone" } },
    mcpServers: [
      { name: "files", transport: "stdio", command: "node", args: ["server.mjs"], agentIds: [HELPER.id] },
      { name: "web", title: "Web", transport: "http", url: "https://x.test/mcp" },
      { name: "off", transport: "http", url: "https://y.test/mcp", enabled: false },
    ],
  });
  const { definition, secrets, notes } = build(harness, { mcpSecrets: { files: { env: { TOKEN: "t" }, headers: {} }, off: { env: {}, headers: { Authorization: "x" } } } });
  assert.deepEqual(definition.services, { embeddings: { providerId: LOCAL.id, modelId: "bge", dimensions: 384 } });
  assert.ok(definition.providers.some((provider) => provider.id === LOCAL.id), "a service's provider joins the definition");
  assert.ok(notes.some((note) => /image model gone no longer exists/.test(note)));
  assert.deepEqual(definition.mcpServers, [
    { name: "files", transport: "stdio", command: "node", args: ["server.mjs"] },
    { name: "web", title: "Web", transport: "http", url: "https://x.test/mcp" },
  ]);
  assert.deepEqual(Object.fromEntries(definition.agents.map((agent) => [agent.name, agent.mcpServers])), { Coder: ["web"], Helper: ["files", "web"] });
  assert.deepEqual(secrets["mcp:files"], { env: { TOKEN: "t" }, headers: {} });
  assert.equal(secrets["mcp:off"], undefined, "a server turned off gets nothing");
  const checked = checkDefinition(definition, { features, families });
  assert.deepEqual(checked.problems, []);
});

test("agents without a model run on the workflow's model, agents with models keep theirs, and the lead is found", () => {
  const bare = { ...CODER, models: [] };
  const workflowModel = { providerId: LOCAL.id, modelId: "workflow-model", name: "Workflow Model", vendor: "Other", providerName: "Local", effort: "high" };
  const { definition } = build({}, { agents: [bare, HELPER], workflowModel });
  assert.deepEqual(definition.agents[0].models.map((model) => [model.modelId, model.effort]), [["workflow-model", "high"]]);
  assert.deepEqual(definition.agents[1].models.map((model) => model.modelId), ["qwen/qwen3-8b"], "an agent with models keeps them");
  assert.ok(definition.providers.some((provider) => provider.id === LOCAL.id), "the workflow model's provider joins the definition");
  assert.equal(leadAgentId(definition), CODER.id);
  assert.deepEqual(checkDefinition(definition, { features, families }).problems, []);
  // Without a workflow model nothing changes: the agent has no model, and no lead starts.
  const without = build({}, { agents: [bare, HELPER] }).definition;
  assert.deepEqual(without.agents[0].models, []);
  assert.equal(leadAgentId(without), null);
  assert.deepEqual(build({}, { workflowModel }).definition.agents[0].models.map((model) => model.modelId), ["qwen/qwen3-8b", "local-model"]);
});

test("the workflow's model needs only a lead, and leaves to the harness's subagent model the agents it serves", () => {
  const bareHelper = { ...HELPER, models: [] };
  const bareCoder = { ...CODER, models: [] };
  const workflowModel = { providerId: LOCAL.id, modelId: "workflow-model", name: "Workflow Model", vendor: "Other", providerName: "Local", effort: null };
  // A lead with a model of its own: the harness starts without the workflow's model; the helper would run on it.
  let use = workflowModelUse(saved({}), [SWARM], [CODER, bareHelper]);
  assert.deepEqual([use.agents.map((agent) => agent.id), use.needed], [[HELPER.id], false]);
  // No agent that starts on launch has a model: the harness needs the workflow's.
  use = workflowModelUse(saved({}), [SWARM], [bareCoder, bareHelper]);
  assert.deepEqual([use.agents.map((agent) => agent.id), use.needed], [[CODER.id, HELPER.id], true]);
  // The harness's "Model for agents without one" serves the helper, which never starts on launch.
  const served = { subagents: { subagentModel: `${LOCAL.id}/spare` } };
  use = workflowModelUse(saved({ options: served }), [SWARM], [bareCoder, bareHelper]);
  assert.deepEqual([use.agents.map((agent) => agent.id), use.needed], [[CODER.id], true]);
  const { definition } = build({ options: served }, { agents: [bareCoder, bareHelper], workflowModel });
  assert.deepEqual(definition.agents.map((agent) => agent.models.map((model) => model.modelId)), [["workflow-model"], []]);
  assert.deepEqual(checkDefinition(definition, { features, families }).problems, []);
});

test("a memory scope gives the harness's swarms a memory of their own; without one, the swarm's memory is today's", async () => {
  const { default: memory } = await import("../../engine/features/memory/feature.mjs");
  const { memoryFileName } = await import("../../engine/features/swarm-shared-state/memory.mjs");
  /** The file of the swarm memory the harness's lead reads, as the engine's memory feature chooses it. */
  const memoryFile = (more) => {
    const checked = checkDefinition(build({}, more).definition, { features, families });
    assert.deepEqual(checked.problems, []);
    const compiled = memory.compile({ definition: checked.definition, options: checked.definition.options, optionsFor: () => ({}), paths: { swarmMemory: "/memory" } });
    return memoryFileName(compiled.preset(checked.definition.agents[0])[0].config.swarmId);
  };
  const boardA = memoryFile({ memoryScope: "66666666-6666-4666-8666-666666666666" });
  const boardB = memoryFile({ memoryScope: "77777777-7777-4777-8777-777777777777" });
  assert.equal(memoryFile({}), `${SWARM.id}.json`);
  assert.equal(memoryFile({ memoryScope: null }), `${SWARM.id}.json`);
  assert.notEqual(boardA, boardB);
  assert.notEqual(boardA, `${SWARM.id}.json`);
  assert.equal(memoryFile({ memoryScope: "66666666-6666-4666-8666-666666666666" }), boardA, "the same scope is the same memory every run");
  // A scope that would make the id too long or unsafe still gives a memory of its own, as a valid id.
  const long = memoryFile({ memoryScope: "x".repeat(200) });
  assert.notEqual(long, `${SWARM.id}.json`);
  assert.notEqual(memoryFile({ memoryScope: "../etc" }), `${SWARM.id}.json`);
});

test("a scoped swarm id stays a valid id of its own when the swarm's id is long", () => {
  const ENTITY_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
  const long = `s${"w".repeat(119)}`;
  const a = scopedSwarmId(long, "66666666-6666-4666-8666-666666666666");
  const b = scopedSwarmId(long, "77777777-7777-4777-8777-777777777777");
  for (const id of [a, b]) assert.match(id, ENTITY_ID);
  assert.notEqual(a, b);
  assert.notEqual(a, long);
  assert.equal(scopedSwarmId(long, "66666666-6666-4666-8666-666666666666"), a, "the same scope is the same id every time");
  // Two long swarm ids that share their beginning still remember apart on one board.
  assert.notEqual(scopedSwarmId(`${long}x`, "b1"), scopedSwarmId(`${long}y`, "b1"));
  assert.equal(scopedSwarmId(long, null), long);
});
