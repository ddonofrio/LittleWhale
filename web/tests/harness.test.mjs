// A harness's saved shape: how it is checked, which shape is the old one, and what it takes from its swarms.
import assert from "node:assert/strict";
import { test } from "node:test";
import { harnessAgentIds, isOldHarness, normalizeHarness } from "../public/harness.js";

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const S1 = "33333333-3333-4333-8333-333333333333";
const S2 = "44444444-4444-4444-8444-444444444444";

test("a harness holds a name, its swarms, its values, and agents' own values", () => {
  const options = { "step-limit": { maxSteps: 40 } };
  const agentOptions = { [A]: { "compaction-strategy": { compactionStrategy: "rolling" } } };
  const harness = normalizeHarness({ name: "  Main  ", swarmIds: [S1], options, agentOptions, id: "ignored", builtin: true });
  assert.deepEqual(harness, { name: "Main", swarmIds: [S1], options, agentOptions, services: {}, mcpServers: [] });
  assert.notEqual(harness.options, options, "the values are copies");
  assert.deepEqual(normalizeHarness({}), { name: "New Harness", swarmIds: [], options: {}, agentOptions: {}, services: {}, mcpServers: [] });
});

test("swarms repeat once, and swarms and agents that do not exist are dropped", () => {
  const harness = normalizeHarness({ swarmIds: [S1, S1, S2], agentOptions: { [A]: {}, [B]: {} } }, { swarmIds: new Set([S1]), agentIds: new Set([A]) });
  assert.deepEqual(harness.swarmIds, [S1]);
  assert.deepEqual(Object.keys(harness.agentOptions), [A]);
});

test("malformed harnesses are rejected", () => {
  for (const value of [
    null,
    [],
    { name: 5 },
    { name: "x".repeat(81) },
    { swarmIds: ["not-an-id"] },
    { swarmIds: Array.from({ length: 17 }, (_, index) => `${String(index).padStart(8, "0")}-1111-4111-8111-111111111111`) },
    { options: [] },
    { options: { "step-limit": 40 } },
    { agentOptions: { "not-an-id": {} } },
    { agentOptions: { [A]: { "step-limit": [] } } },
  ]) {
    assert.equal(normalizeHarness(value), null, JSON.stringify(value));
  }
});

test("the shape saved before the engine's options is told apart", () => {
  assert.equal(isOldHarness({ name: "Old", preset: "kilo", swarmIds: [] }), true);
  assert.equal(isOldHarness({ run: { maxSteps: 3 } }), true);
  assert.equal(isOldHarness({ compaction: { scope: "all" } }), true);
  assert.equal(isOldHarness({ name: "New", swarmIds: [], options: {} }), false);
  assert.equal(isOldHarness({ name: "Bare" }), false);
  assert.equal(isOldHarness(null), false);
});

test("a harness's agents are those of its swarms, each once, in order", () => {
  const swarms = [
    { id: S1, agents: [{ agentId: B }, { agentId: A }] },
    { id: S2, agents: [{ agentId: A }] },
  ];
  assert.deepEqual(harnessAgentIds({ swarmIds: [S2, S1] }, swarms), [A, B]);
  assert.deepEqual(harnessAgentIds({ swarmIds: [] }, swarms), []);
});

test("a harness names models for other jobs and MCP servers; a malformed one is refused", () => {
  const P = "55555555-5555-4555-8555-555555555555";
  const harness = normalizeHarness(
    {
      services: { embeddings: { providerId: P, modelId: " bge ", dimensions: 384 }, image: { providerId: P, modelId: "" } },
      mcpServers: [
        { name: "files", transport: "stdio", command: " node ", args: ["server.mjs"], url: "ignored", agentIds: [A, B] },
        { name: "web", title: "Web", transport: "http", url: "https://x.test/mcp", command: "ignored", enabled: false },
      ],
    },
    { agentIds: new Set([A]) },
  );
  assert.deepEqual(harness.services, { embeddings: { providerId: P, modelId: "bge", dimensions: 384 } });
  assert.deepEqual(harness.mcpServers, [
    { name: "files", title: "", transport: "stdio", command: "node", args: ["server.mjs"], cwd: "", url: "", enabled: true, agentIds: [A] },
    { name: "web", title: "Web", transport: "http", command: "", args: [], cwd: "", url: "https://x.test/mcp", enabled: false, agentIds: null },
  ]);
  for (const bad of [
    { services: { music: { providerId: P, modelId: "x" } } },
    { services: { embeddings: { providerId: "nope", modelId: "x" } } },
    { mcpServers: [{ name: "bad name", transport: "stdio" }] },
    { mcpServers: [{ name: "a", transport: "ftp" }] },
    { mcpServers: [{ name: "a", transport: "stdio" }, { name: "a", transport: "http" }] },
  ]) assert.equal(normalizeHarness(bad), null, JSON.stringify(bad));
});
