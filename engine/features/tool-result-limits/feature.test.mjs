import assert from "node:assert/strict";
import { test } from "node:test";
import feature, { PLUGIN, limitsOf, readersOf } from "./feature.mjs";

const OPTIONS = {
  toolResultMaxSize: 4000,
  toolResultSizeUnit: "tokens",
  toolResultMaxLines: null,
  toolResultMaxWindowPercent: 25,
  fitResultToRoom: true,
  truncationKeeps: "headAndTail",
  continuationHint: "exactCommand",
};

test("an agent's readers come from its tools, and bash only off Windows", () => {
  assert.deepEqual(readersOf({ tools: ["read", "bash", "subagent"] }, "darwin"), { read: true, bash: true, subagent: true });
  assert.deepEqual(readersOf({ tools: ["bash", "subagent_fork"] }, "win32"), { read: false, bash: false, subagent: true });
});

test("every option has the four preset values the report gives", () => {
  for (const option of feature.options) {
    assert.deepEqual(Object.keys(option.presets).sort(), ["deepseek", "kilo", "littlewhale", "unsloth"], option.id);
    assert.equal(option.perAgent, true, option.id);
  }
  const size = feature.options.find((option) => option.id === "toolResultMaxSize");
  assert.deepEqual(size.presets, { littlewhale: 4000, deepseek: 12500, kilo: 51200, unsloth: 16000 });
});

test("compile gives one root row with each agent's limits by preset", () => {
  const definition = { agents: [{ id: "lead", tools: ["read"], models: [] }, { id: "helper", tools: [], models: [] }], options: {} };
  const out = feature.compile({
    definition,
    optionsFor: (agent) => (agent.id === "helper" ? { ...OPTIONS, toolResultMaxSize: 10 } : OPTIONS),
    paths: { environment: "/env" },
    platform: "linux",
    routes: {},
  });
  assert.equal(out.root.length, 1);
  assert.equal(out.root[0].name, PLUGIN);
  assert.equal(out.root[0].config.environment, "/env");
  assert.equal(out.root[0].config.placement, "tool-result");
  assert.deepEqual(out.root[0].config.agents["lw-lead"], { agentId: "lead", limits: limitsOf(OPTIONS), readers: { read: true, bash: false, subagent: false } });
  assert.equal(out.root[0].config.agents["lw-helper"].limits.maxSize, 10);
});
