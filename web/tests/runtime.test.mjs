// What a harness node runs with on DeepSeek Harness: the Cordis patch, and the rules of LittleWhale's own plugin.
import assert from "node:assert/strict";
import { test } from "node:test";
import { normalizeHarness } from "../public/harness.js";
import { normalizeSwarm } from "../public/swarm.js";
import { announcesAction, cutOutput, insideRoot, pathsOf, textToolCalls } from "../runtime/cordis/harness-rules.mjs";
import { turnsToDrop } from "../runtime/cordis/context-rules.mjs";
import { buildPatch, capabilityOf, literalPrompt, modelChoices, routeName } from "../runtime/dsh-patch.mjs";
import { traceLine } from "../runtime/runner.mjs";

const LEAD = "11111111-1111-4111-8111-111111111111";
const HELPER = "22222222-2222-4222-8222-222222222222";
const PROVIDER = "33333333-3333-4333-8333-333333333333";
const SWARM = "44444444-4444-4444-8444-444444444444";
const agents = [
  {
    id: LEAD,
    name: "Lead",
    description: "",
    toolDescription: "",
    models: [{ providerId: PROVIDER, modelId: "gpt-x", effort: "high" }],
    prompts: [{ path: "vendor/kilo/lead.md" }, { text: "Use {{model}} wisely." }],
    tools: ["vendor/deepseek-harness/files/read.json", "vendor/deepseek-harness/files/write.json", "littlewhale/agents/subagent.json", "littlewhale/memory/memory-read.json"],
  },
  { id: HELPER, name: "Helper", description: "Helps", toolDescription: "", models: [{ providerId: PROVIDER, modelId: "gpt-y", effort: null }], prompts: [], tools: ["vendor/deepseek-harness/shell/bash.json"] },
];
const swarms = [{ id: SWARM, ...normalizeSwarm({ name: "Team", agents: [{ agentId: LEAD, startOnLaunch: true }, { agentId: HELPER }], subagents: { enabled: true, agentIds: [HELPER] } }) }];
const providers = [{ id: PROVIDER, kind: "openai", name: "OpenAI", baseURL: "", apiKey: "sk-secret" }];
const build = (harness) =>
  buildPatch({
    harness,
    swarms,
    agents,
    providers,
    prompts: new Map([["vendor/kilo/lead.md", "You lead."]]),
    toolIds: new Map(),
    root: "/work/env",
    toolSpecs: new Map([["memory_read", { description: "Read the memory.", parameters: [] }]]),
    stateDir: "/home/runs/r/n",
    memoryDir: "/home/swarm-memory",
  });

test("a tool of the library maps to the DeepSeek Harness capability that runs it", () => {
  assert.equal(capabilityOf("vendor/deepseek-harness/files/read.json", new Map()), "read");
  assert.equal(capabilityOf("vendor/deepseek-harness/files/edit.json", new Map()), "edit");
  assert.equal(capabilityOf("littlewhale/agents/subagent.json", new Map()), "subagent");
  assert.equal(capabilityOf("littlewhale/agents/send-message.json", new Map()), "messaging");
  assert.equal(capabilityOf("x/y.json", new Map([["x/y.json", "grep"]])), "search");
  assert.equal(capabilityOf("littlewhale/memory/memory-read.json", new Map()), "swarm");
  assert.equal(capabilityOf("vendor/kilo/other/unknown.json", new Map()), null);
  assert.equal(literalPrompt("a {{b}} c"), "a {​{b}} c");
  assert.equal(routeName({ kind: "custom", id: PROVIDER }), "lw-33333333");
});

test("the patch gives each agent a preset with its prompts and tools, and the lead the route", () => {
  const built = build(normalizeHarness({ name: "H", swarmIds: [SWARM] }));
  assert.deepEqual(built.route, { provider: "openai", model: "gpt-x", effort: "high" });
  assert.deepEqual(Object.values(built.env), ["sk-secret"]);
  assert.equal(JSON.stringify(built.rows).includes("sk-secret"), false);
  const inserted = built.rows.find((row) => row.insert).insert;
  const lead = inserted.find((row) => row.config?.id === "lw-lead");
  const persona = lead.config.plugins.find((plugin) => plugin.id === "persona");
  assert.equal(persona.config.prefix, "You lead.\n\nUse {​{model}} wisely.");
  assert.deepEqual(lead.config.plugins.find((plugin) => plugin.id === "tool-fs").config, { read: true, readImage: true, write: true, edit: false, applyPatch: false });
  const delegation = lead.config.plugins.find((plugin) => plugin.id === "delegation").config;
  assert.deepEqual(delegation.find((row) => row.id === "tool-subagent").config.allowedAgentPresets, ["lw-helper"]);
  const helper = inserted.find((row) => row.config?.id === "lw-helper");
  assert.ok(helper.config.plugins.some((plugin) => plugin.id === "tool-bash"));
  assert.equal(inserted.find((row) => row.id === "agent-preset-registry").config.default, "lw-lead");
  assert.equal(inserted.find((row) => row.id === "littlewhale-harness-rules").config.root, "/work/env");
  assert.ok(built.rows.some((row) => row.id === "tool-fs" && row.disabled));
  assert.deepEqual(built.notes, []);
  const swarmTools = lead.config.plugins.find((plugin) => plugin.id === "littlewhale-swarm-tools").config;
  assert.deepEqual(swarmTools.tools, ["memory_read"]);
  assert.equal(swarmTools.memoryFile, `/home/swarm-memory/${SWARM}.json`);
  assert.equal(swarmTools.notices, true);
  assert.deepEqual(helper.config.plugins.find((plugin) => plugin.id === "littlewhale-swarm-tools").config.tools, []);
});

test("a swarm that withholds a memory withholds its tool", () => {
  const closed = [{ ...swarms[0], agents: swarms[0].agents.map((member) => ({ ...member, memory: { ...member.memory, episodic: "none" } })) }];
  const built = buildPatch({ harness: normalizeHarness({ swarmIds: [SWARM] }), swarms: closed, agents, providers, prompts: new Map(), toolIds: new Map(), root: "/w", toolSpecs: new Map([["memory_read", { description: "", parameters: [] }]]) });
  const lead = built.rows.find((row) => row.insert).insert.find((row) => row.config?.id === "lw-lead");
  const config = lead.config.plugins.find((plugin) => plugin.id === "littlewhale-swarm-tools").config;
  assert.deepEqual(config.tools, []);
  assert.equal(config.notices, false);
});

test("set_model offers the agent's own models, with unique ids", () => {
  const choices = modelChoices({ models: [{ providerId: PROVIDER, modelId: "m", effort: "none" }, { providerId: "other", modelId: "m" }, { providerId: PROVIDER, modelId: "m", effort: null }] }, providers);
  assert.deepEqual(choices.map((choice) => [choice.id, choice.provider, choice.effort]), [["m", "openai", "off"], ["m@openai", "openai", null]]);
});

test("dropping turns: rolling drops just enough, checkpoint keeps the first message", () => {
  const turns = [{ start: 1, end: 3, tokens: 100 }, { start: 4, end: 6, tokens: 100 }, { start: 7, end: 9, tokens: 100 }];
  assert.equal(turnsToDrop(turns, { strategy: "rolling", total: 250, limit: 300 }), null);
  assert.deepEqual(turnsToDrop(turns, { strategy: "rolling", total: 350, limit: 300 }), { start: 1, end: 3, dropped: 1 });
  assert.deepEqual(turnsToDrop(turns, { strategy: "rolling", total: 350, limit: 300, headroomPercent: 50 }), { start: 1, end: 6, dropped: 2 });
  assert.deepEqual(turnsToDrop(turns, { strategy: "rolling", total: 350, limit: 300, tailTurns: 1 }), { start: 1, end: 6, dropped: 2 });
  assert.deepEqual(turnsToDrop(turns, { strategy: "checkpoint", total: 350, limit: 300 }), { start: 2, end: 9, dropped: 3 });
});

test("rolling and checkpoint compaction mount LittleWhale's plugin and leave summaries for overflows", () => {
  const harness = normalizeHarness({ swarmIds: [SWARM], compaction: { scope: "all", all: { auto: true, strategy: "rolling", tailTurns: 2, headroomPercent: 25 } } });
  const lead = build(harness).rows.find((row) => row.insert).insert.find((row) => row.config?.id === "lw-lead");
  const rules = lead.config.plugins.find((plugin) => plugin.id === "littlewhale-context-rules").config;
  assert.equal(rules.strategy, "rolling");
  assert.equal(rules.tailTurns, 2);
  assert.equal(rules.headroomPercent, 25);
  const basic = lead.config.plugins.find((plugin) => plugin.id === "compaction").config.find((row) => row.id === "compaction-basic");
  assert.equal(basic.config.auto, false);
});

test("tool calls written as text are found, and announced actions are noticed", () => {
  assert.deepEqual(textToolCalls('ok <tool_call>{"name":"read","arguments":{"path":"a"}}</tool_call>'), [{ name: "read", arguments: { path: "a" } }]);
  assert.deepEqual(textToolCalls("<function=read><parameter=path>a.txt</parameter></function>"), [{ name: "read", arguments: { path: "a.txt" } }]);
  assert.deepEqual(textToolCalls('```json\n{"name":"grep","parameters":{"q":"x"}}\n```'), [{ name: "grep", arguments: { q: "x" } }]);
  assert.deepEqual(textToolCalls("The answer is 4. {not json}"), []);
  assert.equal(announcesAction("Now I will read the file."), true);
  assert.equal(announcesAction("The file says hi."), false);
  assert.equal(announcesAction("Shall I go on?"), false);
});

test("the harness's options reach the plugins that own them", () => {
  const built = build(normalizeHarness({ name: "H", preset: "unsloth", swarmIds: [SWARM], run: { maxParallelToolCalls: 3, repeatAction: "remind", repeatLimit: 4 } }));
  assert.equal(built.rows.find((row) => row.id === "agent-loop").config.maxParallelToolCalls, 3);
  assert.deepEqual(built.rows.find((row) => row.id === "repeat-tool-reminder").config.thresholds, [4]);
  const rules = built.rows.find((row) => row.insert).insert.find((row) => row.id === "littlewhale-harness-rules").config;
  assert.equal(rules.toolTimeoutMs, 300000);
  assert.equal(rules.maxToolCalls, 50);
});

test("an agent without a model leaves the harness without a route", () => {
  const built = buildPatch({ harness: normalizeHarness({ swarmIds: [SWARM] }), swarms, agents: agents.map((agent) => ({ ...agent, models: [] })), providers, prompts: new Map(), toolIds: new Map(), root: "/w" });
  assert.equal(built.route, null);
});

test("file tools stay inside the environment, and long output is cut", () => {
  assert.equal(insideRoot("/work/env", "a/b.txt"), true);
  assert.equal(insideRoot("/work/env", "/work/env/a"), true);
  assert.equal(insideRoot("/work/env", "../x"), false);
  assert.equal(insideRoot("/work/env", "/etc/passwd"), false);
  assert.deepEqual(pathsOf({ file_path: "a", paths: ["b", 3], other: "c" }), ["a", "b"]);
  assert.equal(cutOutput("1\n2\n3", 2, null), "1\n2");
  assert.equal(cutOutput("abcdef", null, 3), "abc");
  assert.equal(cutOutput("ab", 5, 5), null);
});

test("a catalog route lists a model its installed catalog lacks, with the route's protocol", () => {
  const harness = normalizeHarness({ swarmIds: [SWARM] });
  const routesOf = (built) => built.rows.find((row) => row.id === "llm-pi-ai").config.providers;
  const router = [{ id: PROVIDER, kind: "openrouter", name: "OpenRouter", baseURL: "", apiKey: "k" }];
  const withCatalog = (catalog) =>
    buildPatch({ harness, swarms, agents, providers: router, prompts: new Map(), toolIds: new Map(), root: "/w", catalogChatModels: () => catalog });
  const known = withCatalog(new Map([["gpt-x", "openai-completions"], ["gpt-y", "openai-completions"]]));
  assert.equal(routesOf(known).openrouter.models, undefined);
  const newer = withCatalog(new Map([["gpt-x", "openai-completions"]]));
  assert.deepEqual(routesOf(newer).openrouter.api, "openai-completions");
  assert.deepEqual(routesOf(newer).openrouter.models, [{ id: "gpt-x" }, { id: "gpt-y" }]);
  const mixed = withCatalog(new Map([["gpt-x", "anthropic-messages"]]));
  assert.equal(routesOf(mixed).openrouter.models, undefined);
  assert.ok(mixed.notes.some((note) => note.includes("gpt-y")));
});

test("a node with a live folder mounts the plugin that shows what models write and takes commands", () => {
  const harness = normalizeHarness({ swarmIds: [SWARM] });
  const rows = (liveDir) => buildPatch({ harness, swarms, agents, providers, prompts: new Map(), toolIds: new Map(), root: "/w", liveDir }).rows.find((row) => row.insert).insert;
  assert.deepEqual(rows("/runs/r/n/live").find((row) => row.id === "littlewhale-live").config, { folder: "/runs/r/n/live" });
  assert.equal(rows(null).some((row) => row.id === "littlewhale-live"), false);
});

test("the patch says which LittleWhale agent each preset is and how it compacts", () => {
  const built = build(normalizeHarness({ name: "H", swarmIds: [SWARM] }));
  assert.equal(built.presets.lead, "lw-lead");
  assert.deepEqual(built.presets.presets["lw-lead"], { agentId: LEAD, name: "Lead", compaction: { auto: true, strategy: "summary", thresholdPercent: 75 } });
  assert.equal(built.presets.presets["lw-helper"].name, "Helper");
});

test("a trace keeps a request's tools by name and price, and each message's place and price", () => {
  const header = traceLine("s", { type: "request/header", seq: 3, time: 1, data: { reason: "initial", header: { config: {}, tools: [{ name: "read", description: "d".repeat(400), parameters: {} }] } } });
  assert.deepEqual(header, { sessionId: "s", type: "request/header", seq: 3, time: 1, data: { reason: "initial", tools: [{ name: "read", tokens: 112 }] } });
  const long = traceLine("s", { type: "user/message", seq: 4, time: 2, surfaceOp: "append", data: { content: [{ type: "text", text: "x".repeat(40_000) }] } });
  assert.deepEqual([long.surfaceOp, long.tokens.text], ["append", 10_008]);
  assert.ok(long.data.content[0].text.length < 40_000);
});
