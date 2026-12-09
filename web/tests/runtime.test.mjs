// What a harness node runs with on DeepSeek Harness: the Cordis patch, and the rules of LittleWhale's own plugin.
import assert from "node:assert/strict";
import { test } from "node:test";
import { normalizeHarness } from "../public/harness.js";
import { normalizeSwarm } from "../public/swarm.js";
import { cutOutput, insideRoot, pathsOf } from "../runtime/cordis/harness-rules.mjs";
import { buildPatch, capabilityOf, literalPrompt, routeName } from "../runtime/dsh-patch.mjs";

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
    tools: ["vendor/kilo/files/read.json", "vendor/kilo/files/write.json", "vendor/deepseek-harness/agents/subagent.json", "littlewhale/memory/memory-read.json"],
  },
  { id: HELPER, name: "Helper", description: "Helps", toolDescription: "", models: [{ providerId: PROVIDER, modelId: "gpt-y", effort: null }], prompts: [], tools: ["vendor/kilo/shell/bash.json"] },
];
const swarms = [{ id: SWARM, ...normalizeSwarm({ name: "Team", agents: [{ agentId: LEAD, startOnLaunch: true }, { agentId: HELPER }], subagents: { enabled: true, agentIds: [HELPER] } }) }];
const providers = [{ id: PROVIDER, kind: "openai", name: "OpenAI", baseURL: "", apiKey: "sk-secret" }];
const build = (harness) =>
  buildPatch({ harness, swarms, agents, providers, prompts: new Map([["vendor/kilo/lead.md", "You lead."]]), toolIds: new Map(), root: "/work/env" });

test("a tool of any harness maps to the DeepSeek Harness capability that runs it", () => {
  assert.equal(capabilityOf("vendor/kilo/files/read.json", new Map()), "read");
  assert.equal(capabilityOf("vendor/unsloth-studio/files/edit-file.json", new Map()), "edit");
  assert.equal(capabilityOf("x/y.json", new Map([["x/y.json", "grep"]])), "search");
  assert.equal(capabilityOf("littlewhale/memory/memory-read.json", new Map()), null);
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
  assert.match(built.notes.join(" "), /memory-read/);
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
