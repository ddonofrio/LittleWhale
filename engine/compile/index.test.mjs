import assert from "node:assert/strict";
import { test } from "node:test";
import { checkDefinition } from "../definition/check.mjs";
import { OPTIONAL_ROWS, TOOL_SURFACE_PLUGIN } from "./baseline.mjs";
import { compile, missingNeed } from "./index.mjs";

const PATHS = { environment: "/work/env", node: "/home/nodes/n1", swarmMemory: "/home/swarm-memory" };

/** A feature with one option, a root row, a preset row per agent, a transform, and a note. */
const feature = {
  id: "watch",
  title: "Watch",
  options: [{ id: "level", kind: "select", choices: [{ id: "low" }, { id: "high" }], perAgent: true, presets: { littlewhale: "low", deepseek: "low", kilo: "high", unsloth: "high" } }],
  compile: ({ options, optionsFor, paths }) => ({
    root: [{ id: "watch-root", name: "file:///watch.mjs", config: { level: options.level, folder: paths.environment } }],
    preset: (agent) => [{ id: "watch-agent", name: "file:///watch-agent.mjs", config: { level: optionsFor(agent).level } }],
    gateway: [{ id: "watch-transform" }],
    notes: ["Watching."],
  }),
};

/** A family of two tools, one of which needs a client that answers questions. */
const family = {
  id: "kit",
  title: "Kit",
  tools: [
    { id: "hammer", classes: [{ id: "valid", on: "scripted" }] },
    { id: "ask", needs: { client: "questions" }, classes: [{ id: "valid", on: "scripted" }] },
  ],
  compile: ({ agent, tools }) => ({
    root: [{ id: "kit-service", name: "file:///kit-service.mjs" }],
    preset: [{ id: "kit", name: "file:///kit.mjs", config: { tools } }],
    surface: Object.fromEntries(tools.map((id) => [id, { from: `kit_${id}` }])),
    notes: [`${agent.name} has the kit.`],
  }),
};

function checked(overrides = {}) {
  const value = {
    version: 1,
    name: "Test",
    providers: [{ id: "s", kind: "scripted", api: "openai", baseURL: "http://127.0.0.1:9/v1" }],
    agents: [
      { id: "lead", name: "Lead", prompt: "You lead. {{model}}", models: [{ providerId: "s", modelId: "lead", effort: "none" }], tools: ["hammer", "ask"] },
      { id: "helper", name: "Helper", models: [{ providerId: "s", modelId: "helper" }], tools: ["hammer"] },
    ],
    swarms: [{ id: "w", agents: [{ agentId: "lead", startOnLaunch: true }, { agentId: "helper" }] }],
    agentOptions: { helper: { watch: { level: "high" } } },
    ...overrides,
  };
  const result = checkDefinition(value, { features: [feature], families: [family] });
  assert.deepEqual(result.problems, []);
  return result.definition;
}

function compiled(input = {}) {
  return compile({
    definition: checked(),
    features: [feature],
    families: [family],
    paths: PATHS,
    node: "n1",
    baseURLs: { s: "http://127.0.0.1:1/token/s" },
    bridge: { address: "/tmp/lw.sock", token: "bridge-token" },
    client: { questions: true },
    platform: "darwin",
    ...input,
  });
}

const inserted = (out) => out.rows.find((row) => row.insert).insert;
const presetOf = (out, agentId) => inserted(out).find((row) => row.config?.id === `lw-${agentId}`);

test("compile is pure: the same input gives the same output", () => {
  assert.deepEqual(compiled(), compiled());
});

test("every optional row of the sdk profile is turned off", () => {
  const out = compiled();
  for (const [id] of OPTIONAL_ROWS) assert.ok(out.rows.some((row) => row.id === id && row.disabled === true), id);
});

test("the platform rows point the sandbox, the file sandbox, the shell, and sessions at the environment", () => {
  const out = compiled();
  const config = (id) => out.rows.find((row) => row.id === id)?.config;
  assert.deepEqual(config("sandbox-policy"), { mode: "workspace-write", workspaceRoot: "/work/env" });
  assert.deepEqual(config("fs-sandbox"), { cwd: "/work/env" });
  assert.equal(config("bash-sandbox").cwd, "/work/env");
  assert.deepEqual(config("working-directory"), { defaultDirectory: "/work/env" });
  assert.equal(config("system-prompt").includeHarnessIdentity, false);
});

test("each agent has a preset with its prompt as persona, with `{{` broken", () => {
  const preset = presetOf(compiled(), "lead");
  assert.equal(preset.name, "@deepseek-ai/dsh-agent-preset");
  const persona = preset.config.plugins.find((row) => row.id === "persona");
  assert.equal(persona.config.prefix, "You lead. {​{model}}");
  assert.equal(presetOf(compiled(), "helper").config.plugins[0].config.prefix, "You are Helper.");
});

test("the preset registry defaults to the lead's preset, and the lead row puts root agents on it", () => {
  const rows = inserted(compiled());
  assert.deepEqual(rows.find((row) => row.id === "agent-preset-registry").config, { default: "lw-lead" });
  assert.deepEqual(rows.find((row) => row.id === "littlewhale-lead").config, { preset: "lw-lead" });
});

test("the lead's route names the runtime route, the model, and the effort", () => {
  assert.deepEqual(compiled().lead, { agentId: "lead", preset: "lw-lead", provider: "lw-s", model: "lead", effort: "off" });
});

test("a feature's root rows, per-agent preset rows, transforms, and notes are merged", () => {
  const out = compiled();
  assert.deepEqual(inserted(out).find((row) => row.id === "watch-root").config, { level: "low", folder: "/work/env" });
  const level = (agentId) => presetOf(out, agentId).config.plugins.find((row) => row.id === "watch-agent").config.level;
  assert.equal(level("lead"), "low");
  assert.equal(level("helper"), "high");
  assert.deepEqual(out.transforms.map((transform) => transform.id), ["request-fields", "watch-transform"]);
  assert.ok(out.notes.includes("Watching."));
});

test("a family's surface maps each tool id to the name its plugin registers", () => {
  const surface = presetOf(compiled(), "lead").config.plugins.find((row) => row.id === "littlewhale-tool-surface");
  assert.equal(surface.name, TOOL_SURFACE_PLUGIN);
  assert.deepEqual(surface.config.tools, { hammer: { from: "kit_hammer" }, ask: { from: "kit_ask" } });
});

test("an agent without tools still gets an empty tool surface", () => {
  const def = checked({ agents: [{ id: "lead", name: "Lead", models: [{ providerId: "s", modelId: "lead" }], tools: [] }], swarms: [{ id: "w", agents: [{ agentId: "lead" }] }], agentOptions: {} });
  const out = compiled({ definition: def });
  assert.deepEqual(presetOf(out, "lead").config.plugins.find((row) => row.id === "littlewhale-tool-surface").config.tools, {});
});

test("a feature's executor settings join each agent's tool surface row", () => {
  const tuning = { id: "tuning", options: [], compile: () => ({ executor: (agent) => ({ maxParallel: agent.id === "lead" ? 2 : 5 }) }) };
  const out = compiled({ features: [feature, tuning] });
  const config = (agentId) => presetOf(out, agentId).config.plugins.find((row) => row.id === "littlewhale-tool-surface").config;
  assert.deepEqual(config("lead"), { maxParallel: 2, tools: { hammer: { from: "kit_hammer" }, ask: { from: "kit_ask" } } });
  assert.equal(config("helper").maxParallel, 5);
});

test("two features setting one executor setting, or a feature setting the surface, are errors", () => {
  const one = { id: "one", options: [], compile: () => ({ executor: { maxParallel: 1 } }) };
  const two = { id: "two", options: [], compile: () => ({ executor: { maxParallel: 2 } }) };
  assert.throws(() => compiled({ features: [one, two] }), /The feature "one" and The feature "two" both set the tool executor's "maxParallel" for agent "lead"/);
  const surface = { id: "surface", options: [], compile: () => ({ executor: { tools: {} } }) };
  assert.throws(() => compiled({ features: [surface] }), /the tool families own the surface/);
});

test("a feature may add a tool of its own to an agent's surface, after the families' tools, but not take a family's tool id", () => {
  const own = { id: "own", options: [], compile: () => ({ tools: (agent) => (agent.id === "lead" ? { finish: { from: "finish" } } : {}) }) };
  const out = compiled({ features: [feature, own] });
  const tools = (agentId) => presetOf(out, agentId).config.plugins.find((row) => row.id === "littlewhale-tool-surface").config.tools;
  assert.deepEqual(Object.keys(tools("lead")), ["hammer", "ask", "finish"]);
  assert.deepEqual(tools("lead").finish, { from: "finish" });
  assert.equal(tools("helper").finish, undefined);
  const clash = { id: "clash", options: [], compile: () => ({ tools: { hammer: { from: "mine" } } }) };
  assert.throws(() => compiled({ features: [clash] }), /The feature "clash" added the tool hammer to agent "lead", which the tool family "kit" offers/);
});

test("a family's identical root row, given for each agent, is mounted once", () => {
  assert.equal(inserted(compiled()).filter((row) => row.id === "kit-service").length, 1);
});

test("a tool the client cannot serve is not offered, and a note says which, to whom, and why", () => {
  const out = compiled({ client: {} });
  const surface = presetOf(out, "lead").config.plugins.find((row) => row.id === "littlewhale-tool-surface");
  assert.deepEqual(Object.keys(surface.config.tools), ["hammer"]);
  assert.ok(out.notes.includes("The tool ask is not offered to Lead: it needs a client that answers questions, and this node's client does not."), out.notes.join("\n"));
});

test("a tool needing another platform is not offered", () => {
  assert.equal(missingNeed({ needs: { platform: "win32" } }, { client: {}, platform: "darwin" }), "the win32 platform, and this node runs on darwin");
  assert.equal(missingNeed({ needs: { platform: "posix" } }, { client: {}, platform: "linux" }), null);
  assert.equal(missingNeed({}, { client: {}, platform: "linux" }), null);
});

test("a tool needing a client that shows a kind is offered only when the client's shows names it", () => {
  assert.equal(missingNeed({ needs: { shows: "html" } }, { client: { shows: ["chart"] }, platform: "linux" }), 'a client that shows HTML pages (client.shows "html"), and this node\'s client does not');
  assert.equal(missingNeed({ needs: { shows: "chart" } }, { client: {}, platform: "linux" }), 'a client that shows charts (client.shows "chart"), and this node\'s client does not');
  assert.equal(missingNeed({ needs: { shows: "chart" } }, { client: { shows: ["chart", "html"] }, platform: "linux" }), null);
});

test("a tool needing a service is offered only when the definition names a model for it", () => {
  const node = { client: {}, platform: "linux" };
  assert.equal(missingNeed({ needs: { service: "embeddings" } }, node), "the embeddings service, and the harness's definition names no model for it (services.embeddings)");
  assert.equal(missingNeed({ needs: { service: "embeddings" } }, { ...node, services: { embeddings: { providerId: "s", modelId: "e" } } }), null);
  const needy = { ...family, id: "needy", tools: [{ id: "hammer", needs: { service: "embeddings" }, classes: [] }] };
  const out = compiled({ families: [needy] });
  assert.ok(out.notes.includes("The tool hammer is not offered to Lead: it needs the embeddings service, and the harness's definition names no model for it (services.embeddings)."), out.notes.join("\n"));
  const served = compiled({ families: [needy], definition: checked({ services: { embeddings: { providerId: "s", modelId: "embedder", dimensions: 8 } } }) });
  assert.ok(!served.notes.some((note) => note.includes("needs the embeddings service")));
});

test("the services row tells the runtime where each service is: the gateway's URL of its provider, the model, and its settings", () => {
  const out = compiled({ definition: checked({ services: { embeddings: { providerId: "s", modelId: "embedder", dimensions: 8 } } }) });
  const row = inserted(out).find((item) => item.id === "littlewhale-services");
  assert.deepEqual(row.config, { services: { embeddings: { providerId: "s", modelId: "embedder", baseURL: "http://127.0.0.1:1/token/s", api: "openai", settings: { dimensions: 8 } } } });
  assert.deepEqual(inserted(compiled()).find((item) => item.id === "littlewhale-services").config, { services: {} });
});

test("a tool needing a program is offered only when the program, or one of several, is on the PATH", () => {
  const node = { client: {}, platform: "linux", binaries: (name) => name === "gopls" };
  assert.equal(missingNeed({ needs: { binary: "git" } }, node), "the program git, and this machine has none on its PATH");
  assert.equal(missingNeed({ needs: { binary: ["clangd", "rust-analyzer"] } }, node), "one of the programs clangd, rust-analyzer, and this machine has none on its PATH");
  assert.equal(missingNeed({ needs: { binary: ["clangd", "gopls"] } }, node), null);
  assert.equal(missingNeed({ needs: { binary: "git" } }, { client: {}, platform: "linux" }), null);
});

test("two contributions setting one row id are an error naming both", () => {
  const twin = { ...feature, id: "twin", compile: () => ({ root: [{ id: "watch-root", name: "file:///other.mjs" }] }) };
  assert.throws(() => compiled({ features: [feature, twin] }), /The feature "watch" and The feature "twin" both set the row "watch-root" in the root/);
});

test("two contributions setting one preset row id are an error naming both and the agent", () => {
  const twin = { ...feature, id: "twin", compile: () => ({ preset: [{ id: "kit", name: "file:///x.mjs" }] }) };
  assert.throws(() => compiled({ features: [twin] }), /The feature "twin" and The tool family "kit" both set the row "kit" in the preset of agent "lead"/);
});

test("a contribution may not take a row id of the engine's runtime", () => {
  const thief = { ...feature, id: "thief", compile: () => ({ root: [{ id: "littlewhale-bridge", name: "file:///x.mjs" }] }) };
  assert.throws(() => compiled({ features: [thief] }), /both set the row "littlewhale-bridge"/);
});

test("the health row expects every inserted row", () => {
  const rows = inserted(compiled());
  const health = rows.find((row) => row.id === "littlewhale-health").config;
  assert.deepEqual(health.rows, rows.map((row) => row.id));
  assert.deepEqual(health.presets, ["lw-lead", "lw-helper"]);
});

test("the environment holds the bridge, the node, and the gateway's own key, and no provider key", () => {
  const out = compiled({ vendor: "/v" });
  assert.deepEqual(out.env, {
    DSH_PERMISSION_MODE: "workspace-write",
    DSH_MAX_TOKENS_AS_SUCCESS: "false",
    LITTLEWHALE_GATEWAY_KEY: "littlewhale-gateway",
    LITTLEWHALE_BRIDGE: "/tmp/lw.sock",
    LITTLEWHALE_BRIDGE_TOKEN: "bridge-token",
    LITTLEWHALE_NODE: "n1",
    LITTLEWHALE_DSH: "/v",
  });
});

test("a feature's patch rows change platform rows after the baseline, and features and families are told each provider's route", () => {
  let seen = null;
  const limits = { ...feature, id: "limits", compile: ({ routes }) => ((seen = routes), { patch: [{ id: "subagent", config: { maxActiveSubagents: 99 } }] }) };
  const out = compiled({ features: [limits] });
  const at = out.rows.findIndex((row) => row.id === "subagent");
  assert.deepEqual(out.rows[at], { id: "subagent", config: { maxActiveSubagents: 99 } });
  assert.ok(at > out.rows.findIndex((row) => row.id === "working-directory") && at < out.rows.findIndex((row) => row.insert));
  assert.deepEqual(seen, { s: "lw-s" });
  let familySeen = null;
  const kit = { ...family, compile: (input) => ((familySeen = input.routes), family.compile(input)) };
  compiled({ families: [kit] });
  assert.deepEqual(familySeen, { s: "lw-s" });
  const twin = { ...limits, id: "twin", compile: () => ({ patch: [{ id: "subagent", config: { maxActiveSubagents: 3 } }] }) };
  assert.throws(() => compiled({ features: [limits, twin] }), /both set the row "subagent" in the platform rows/);
});

test("a row two contributions give identically, such as a service they share, is mounted once", () => {
  const shared = { id: "shared-index", name: "file:///index.mjs", config: { folder: "/env" } };
  const one = { ...feature, id: "one", compile: () => ({ root: [shared] }) };
  const two = { ...feature, id: "two", compile: () => ({ root: [{ ...shared, config: { folder: "/env" } }] }) };
  const out = compiled({ features: [one, two] });
  assert.equal(out.rows.at(-1).insert.filter((row) => row.id === "shared-index").length, 1);
});

test("the request-fields transform comes first, before the features' transforms", () => {
  const out = compiled({ features: [feature] });
  assert.equal(out.transforms[0].id, "request-fields");
  assert.deepEqual(out.transforms.slice(1), [{ id: "watch-transform" }]);
});

test("features are told the gateway's URL of each provider", () => {
  let seen = null;
  const looking = { ...feature, id: "looking", compile: ({ baseURLs }) => ((seen = baseURLs), {}) };
  compiled({ features: [looking] });
  assert.deepEqual(seen, { s: "http://127.0.0.1:1/token/s" });
});

test("a feature's time-outs go to the gateway, and the runtime routes' own timers step aside", () => {
  const timing = { ...feature, id: "timing", compile: () => ({ timeouts: { firstByteTimeoutMs: 1000, idleTimeoutMs: null } }) };
  const out = compiled({ features: [timing] });
  assert.deepEqual(out.timeouts, { firstByteTimeoutMs: 1000, idleTimeoutMs: null });
  const route = out.rows.find((row) => row.id === "llm-pi-ai").config.providers["lw-s"];
  assert.equal(route.timeoutMs, 2_147_483_647);
  assert.equal(route.streamIdleTimeoutMs, 2_147_483_647);
  assert.equal(compiled().timeouts, null);
  assert.equal(compiled().rows.find((row) => row.id === "llm-pi-ai").config.providers["lw-s"].streamIdleTimeoutMs, undefined);
  assert.throws(() => compiled({ features: [timing, { ...timing, id: "timing-too" }] }), /both set the gateway's time-outs/);
});

test("a feature's compile is given the tool families, to read what each tool's arguments are", () => {
  let seen = null;
  const reader = { id: "reader", title: "Reader", options: [], compile: ({ families }) => ((seen = families), {}) };
  compile({ definition: checked(), features: [reader], families: [family], paths: PATHS, node: "n1", baseURLs: { s: "http://127.0.0.1:1/token/s" }, bridge: { address: "/tmp/lw.sock", token: "t" }, client: { questions: true }, platform: "darwin" });
  assert.deepEqual(seen, [family]);
});

test("a feature's compile is given each agent's tool declarations: its families' tools and the tools features declare for it, whatever their order", () => {
  const kit = { ...family, tools: [{ ...family.tools[0], paths: ["file_path"], readOnly: true }, family.tools[1]] };
  const seen = {};
  const reader = { id: "reader", title: "Reader", options: [], compile: ({ definition, declarations }) => (definition.agents.forEach((agent) => (seen[agent.id] = declarations(agent))), {}) };
  const declarer = {
    id: "declarer",
    title: "Declarer",
    options: [],
    declareTools: ({ agent }) => (agent.id === "lead" ? { strike: { as: { tool: "hammer", arguments: { file_path: "{nail}" } } } } : {}),
    compile: () => ({ tools: (agent) => (agent.id === "lead" ? { strike: { from: "strike" } } : {}) }),
  };
  compiled({ features: [reader, declarer], families: [kit] });
  assert.deepEqual(seen.lead, {
    hammer: { paths: ["file_path"], urls: [], commands: [], readOnly: true },
    ask: { paths: [], urls: [], commands: [], readOnly: false },
    strike: { as: { tool: "hammer", arguments: { file_path: "{nail}" } } },
  });
  assert.deepEqual(seen.helper, { hammer: { paths: ["file_path"], urls: [], commands: [], readOnly: true } });
});

test("a feature's declareTools is given its options for the agent, and may not declare a tool a family declares for that agent", () => {
  let given = null;
  const declarer = { id: "watch2", title: "Watch", options: [], declareTools: ({ optionsFor, agent }) => ((given ??= { agent: agent.id, options: optionsFor(agent) }), {}), compile: () => ({}) };
  compiled({ features: [declarer] });
  assert.deepEqual(given, { agent: "lead", options: {} });
  const clash = { id: "clash", title: "Clash", options: [], declareTools: () => ({ hammer: { as: { tool: "ask", arguments: {} } } }), compile: () => ({}) };
  assert.throws(() => compiled({ features: [clash] }), /The feature "clash" declares the tool hammer for agent "lead", which the tool family "kit" declares\. Give the feature's tool another id\./);
  const twice = { ...clash, id: "twice", declareTools: () => ({ strike: { as: { tool: "hammer", arguments: {} } } }) };
  assert.throws(() => compiled({ features: [{ ...twice, id: "first" }, twice] }), /The feature "twice" declares the tool strike for agent "lead", which the feature "first" declares\. Give the feature's tool another id\./);
});
