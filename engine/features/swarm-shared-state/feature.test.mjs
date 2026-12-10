import assert from "node:assert/strict";
import { test } from "node:test";
import { problemsOfFeature } from "../../definition/options.mjs";
import feature, { MEMORY_TOOLS, PLUGIN } from "./feature.mjs";

const MEMORY = { fullContext: "readwrite", compactedContext: "readwrite", dialogue: "read", episodic: "readwrite", plans: "readwrite" };
const definition = (tools) => ({ agents: [{ id: "lead", tools }], swarms: [{ id: "main", agents: [{ agentId: "lead", memory: MEMORY }] }] });

test("the swarm-shared-state feature is a sound declaration", () => {
  assert.deepEqual(problemsOfFeature(feature), []);
  assert.deepEqual(feature.options[0].presets, { littlewhale: true, deepseek: false, kilo: false, unsloth: false });
});

test("the memory tools are the nine of the memory family", () => {
  assert.deepEqual(MEMORY_TOOLS.sort(), ["memory_delete", "memory_read", "memory_write", "read_compacted_context", "read_context", "read_dialogue", "reset_context", "write_compacted_context", "write_context"]);
});

test("compile mounts the plugin at the root with the memory folder, the option, and every access table", () => {
  assert.deepEqual(feature.compile({ definition: definition([]), options: { memoryNotices: true }, paths: { swarmMemory: "/home/swarm-memory", node: "/home/nodes/n1" } }), {
    root: [{ id: "littlewhale-swarm-state", name: PLUGIN, config: { folder: "/home/swarm-memory", nodeFolder: "/home/nodes/n1", notices: true, access: { main: { lead: MEMORY } } } }],
  });
});

test("compile mounts nothing when no agent hears of the memory or has a memory tool", () => {
  assert.deepEqual(feature.compile({ definition: definition(["read"]), options: { memoryNotices: false }, paths: { swarmMemory: "/m" } }), {});
  assert.equal(feature.compile({ definition: definition(["memory_read"]), options: { memoryNotices: false }, paths: { swarmMemory: "/m" } }).root.length, 1);
  // The plan tools need it too, for the plans stopped agents leave.
  assert.equal(feature.compile({ definition: definition(["read_plans"]), options: { memoryNotices: false }, paths: { swarmMemory: "/m" } }).root.length, 1);
});
