import assert from "node:assert/strict";
import { test } from "node:test";
import { problemsOfFeature } from "../../definition/options.mjs";
import mcp, { PLUGIN } from "./feature.mjs";

const OPTIONS = Object.fromEntries(mcp.options.map((option) => [option.id, option.presets.littlewhale]));

const DEFINITION = {
  agents: [
    { id: "lead", name: "Lead", tools: [], mcpServers: ["store"], models: [{ providerId: "p", modelId: "m", contextWindow: 32000 }] },
    { id: "coder", name: "Coder", tools: ["mcp_tool_search"], mcpServers: ["store"], models: [] },
    { id: "plain", name: "Plain", tools: [], models: [] },
  ],
  mcpServers: [{ name: "store", title: "Store", transport: "http", url: "http://127.0.0.1:1/mcp", enabled: true }],
};

test("the mcp feature is a sound declaration", () => {
  assert.deepEqual(problemsOfFeature(mcp), []);
});

test("the presets reproduce each project: DeepSeek Harness loads eagerly and never asks, Kilo Code always asks, Unsloth Studio searches and starts no local server", () => {
  const presets = Object.fromEntries(mcp.options.map((option) => [option.id, option.presets]));
  assert.deepEqual(presets.mcpToolLoading, { littlewhale: "auto-search", deepseek: "eager", kilo: "eager", unsloth: "auto-search" });
  assert.deepEqual(presets.mcpApproval, { littlewhale: "risky-verbs", deepseek: "never", kilo: "always", unsloth: "risky-verbs" });
  assert.deepEqual(presets.mcpStdio, { littlewhale: true, deepseek: true, kilo: true, unsloth: false });
  assert.deepEqual(presets.mcpCallTimeoutSeconds, { littlewhale: 120, deepseek: 60, kilo: null, unsloth: 300 });
});

test("compile mounts the plugin, the dynamic surface, and mcp_tool_search only for agents given a server", () => {
  const out = mcp.compile({ definition: DEFINITION, options: OPTIONS, paths: { environment: "/env" }, routes: { p: "lw-p" } });
  const [lead, coder, plain] = DEFINITION.agents;
  const [row] = out.preset(lead);
  assert.equal(row.id, "littlewhale-mcp");
  assert.equal(row.name, PLUGIN);
  assert.equal(row.config.servers[0].url, "http://127.0.0.1:1/mcp");
  assert.deepEqual(out.executor(lead), { dynamic: [{ prefix: "mcp__store__", label: "[Store] " }] });
  assert.deepEqual(out.tools(lead), { mcp_tool_search: { from: "mcp_tool_search" } });
  // An agent that lists the tool gets it from the family.
  assert.deepEqual(out.tools(coder), {});
  assert.deepEqual(out.preset(plain), []);
  assert.deepEqual(out.executor(plain), {});
  assert.deepEqual(out.tools(plain), {});
  assert.deepEqual(out.notes, []);
});
