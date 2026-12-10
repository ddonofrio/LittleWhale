import assert from "node:assert/strict";
import { test } from "node:test";
import { problemsOfFamily } from "../../definition/options.mjs";
import family, { PLUGIN } from "./family.mjs";
import { LIBRARY, libraryTool, noAccessText } from "./texts.mjs";

const NONE = { fullContext: "none", compactedContext: "none", dialogue: "none", episodic: "none", plans: "none" };
const definition = (memory) => ({ agents: [{ id: "lead", name: "Lead" }], swarms: [{ id: "main", agents: [{ agentId: "lead", memory }] }] });

test("the memory family is a sound declaration of the nine library tools", () => {
  assert.deepEqual(problemsOfFamily(family), []);
  assert.deepEqual(family.tools.map((tool) => tool.id).sort(), Object.keys(LIBRARY).sort());
  for (const tool of family.tools) assert.ok(tool.classes.some((item) => item.id === "live"), tool.id);
});

test("each tool's description is its prompt's body and its parameters its library file's", () => {
  const { description, parameters } = libraryTool("memory_write");
  assert.match(description, /^Set a key of the swarm's episodic memory to a value/);
  assert.doesNotMatch(description, /## Parameters|^---/);
  assert.deepEqual(Object.keys(parameters), ["key", "value"]);
  assert.equal(parameters.key.required, true);
  for (const id of Object.keys(LIBRARY)) assert.ok(libraryTool(id).description.length > 50, id);
});

test("compile gives the agent the tools its swarm's table allows, and a note for each other", () => {
  const out = family.compile({ definition: definition({ ...NONE, episodic: "read", dialogue: "read" }), agent: { id: "lead", name: "Lead" }, tools: ["memory_read", "memory_write", "read_dialogue"] });
  assert.deepEqual(out.preset, [{ id: "littlewhale-memory-tools", name: PLUGIN, config: { tools: ["memory_read", "read_dialogue"] } }]);
  assert.deepEqual(Object.keys(out.surface), ["memory_read", "read_dialogue"]);
  assert.deepEqual(out.notes, ["The tool memory_write is not offered to Lead: its swarm does not give it Write access to Episodic Memory."]);
});

test("compile mounts nothing when the swarm allows none of the agent's tools", () => {
  assert.deepEqual(family.compile({ definition: definition(NONE), agent: { id: "lead", name: "Lead" }, tools: ["read_context"] }), {
    notes: ["The tool read_context is not offered to Lead: its swarm does not give it Read access to Full Context."],
  });
  assert.equal(noAccessText("memory_read"), "memory_read is not available to you: your swarm does not give you that access to its memory.");
});
