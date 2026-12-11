import assert from "node:assert/strict";
import { test } from "node:test";
import { accessOf, accessRefusal, accessTables, allows, swarmsAllowing, tableAllows } from "./access.mjs";

const FULL = { fullContext: "readwrite", compactedContext: "readwrite", dialogue: "read", episodic: "readwrite", plans: "readwrite" };
const NONE = { fullContext: "none", compactedContext: "none", dialogue: "none", episodic: "none", plans: "none" };

const definition = {
  agents: [{ id: "lead", name: "Lead" }, { id: "reader", name: "Reader" }, { id: "loner", name: "Loner" }],
  swarms: [
    { id: "a", agents: [{ agentId: "lead", memory: FULL }, { agentId: "reader", memory: { ...NONE, episodic: "read", compactedContext: "write" } }] },
    { id: "b", agents: [{ agentId: "reader", memory: { ...NONE, plans: "write" } }] },
  ],
};

test("readwrite allows both operations; read and write allow their own; none allows neither", () => {
  assert.ok(allows("readwrite", "read") && allows("readwrite", "write"));
  assert.ok(allows("read", "read") && !allows("read", "write"));
  assert.ok(allows("write", "write") && !allows("write", "read"));
  assert.ok(!allows("none", "read") && !allows(undefined, "read"));
});

test("an agent's tables are its memory access in each swarm it belongs to", () => {
  assert.deepEqual(Object.keys(accessOf(definition, "reader")), ["a", "b"]);
  assert.deepEqual(accessOf(definition, "loner"), {});
  assert.equal(accessTables(definition).a.reader.episodic, "read");
});

test("each tool needs its memory and operation; reset_context comes with write access to either context", () => {
  const table = { ...NONE, episodic: "read", compactedContext: "write" };
  assert.ok(tableAllows(table, "memory_read"));
  assert.ok(!tableAllows(table, "memory_write"));
  assert.ok(tableAllows(table, "reset_context"));
  assert.ok(tableAllows(table, "write_compacted_context"));
  assert.ok(!tableAllows(table, "read_dialogue"));
  assert.ok(tableAllows(table, "list_agents"));
});

test("the swarms allowing a tool are those whose table gives the access, in order", () => {
  assert.deepEqual(swarmsAllowing(definition, "reader", "todo_write"), ["b"]);
  assert.deepEqual(swarmsAllowing(definition, "reader", "memory_read"), ["a"]);
  assert.deepEqual(swarmsAllowing(definition, "reader", "memory_write"), []);
});

test("a tool is withheld with a sentence naming the access it needs, unless one of the agent's swarms gives it", () => {
  const reader = definition.agents[1];
  assert.equal(accessRefusal(definition, reader, "memory_read"), null);
  assert.equal(accessRefusal(definition, reader, "todo_write"), null);
  assert.equal(accessRefusal(definition, reader, "memory_write"), "its swarm does not give it Write access to Episodic Memory");
  assert.equal(accessRefusal(definition, reader, "read_plans"), "its swarm does not give it Read access to Plans");
  assert.equal(accessRefusal(definition, { id: "lead" }, "reset_context"), null);
  assert.equal(accessRefusal(definition, { id: "x" }, "reset_context"), "it is in no swarm");
});

test("an agent in no swarm keeps its own plan but no shared memory", () => {
  const loner = definition.agents[2];
  assert.equal(accessRefusal(definition, loner, "todo_write"), null);
  assert.equal(accessRefusal(definition, loner, "memory_read"), "it is in no swarm");
  assert.equal(accessRefusal(definition, { id: "reader" }, "reset_context"), null);
  assert.equal(
    accessRefusal({ swarms: [{ id: "s", agents: [{ agentId: "r", memory: NONE }] }] }, { id: "r" }, "reset_context"),
    "its swarm does not give it Write access to Full Context or Write access to Compacted Context",
  );
});
