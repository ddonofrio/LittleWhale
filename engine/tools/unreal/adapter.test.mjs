import assert from "node:assert/strict";
import { test } from "node:test";
import { callTool, fillOptional, parseDescribe, parseToolsetNames, prepare, repair, schemaCache, SCHEMA_TTL_MS } from "./adapter.mjs";

const DESCRIBE = JSON.stringify({
  tools: [
    { name: "EditorTools.spawn_actor", inputSchema: { type: "object", properties: { cls: { type: "string" }, rotation: { type: "object" }, label: { type: "string", default: "Actor" } }, required: ["cls"] } },
    { name: "EditorTools.delete_actor", inputSchema: { type: "object", properties: { name: { type: "string" } }, required: ["name"] } },
  ],
});
const LISTING = "Toolsets:\n- EditorTools: Spawns and deletes actors.\n- unsloth_level_tools.LevelSaveTools: Saves the level.\n";

/** A describe function that answers from fixed texts and counts its calls. */
function describer() {
  const calls = [];
  const describe = async (tool, args) => {
    calls.push([tool, args]);
    if (tool === "describe_toolset") return args.toolset_name === "EditorTools" ? DESCRIBE : "Error: Toolset not found";
    return LISTING;
  };
  return { describe, calls };
}

test("prepare strips the toolset's prefix from a tool name that repeats it", () => {
  assert.deepEqual(prepare({ toolset_name: "a.B", tool_name: "a.B.save", arguments: {} }), { toolset_name: "a.B", tool_name: "save", arguments: {} });
});

test("prepare splits a dotted tool name given without a toolset", () => {
  assert.deepEqual(prepare({ tool_name: "unsloth_level_tools.LevelSaveTools.save_current_level" }), { toolset_name: "unsloth_level_tools.LevelSaveTools", tool_name: "save_current_level" });
  assert.deepEqual(prepare({ toolset_name: "", tool_name: "a.b" }), { toolset_name: "a", tool_name: "b" });
});

test("prepare leaves other arguments as they are", () => {
  const plain = { toolset_name: "a", tool_name: "b" };
  assert.equal(prepare(plain), plain);
  const other = { toolset_name: "x", tool_name: "a.b" };
  assert.equal(prepare(other), other);
  assert.equal(prepare("text"), "text");
  const trailing = { tool_name: "a." };
  assert.equal(prepare(trailing), trailing);
});

test("parseDescribe keys each schema by the tool's short name, and reads nothing from a text that is not JSON", () => {
  assert.deepEqual(Object.keys(parseDescribe(DESCRIBE)), ["spawn_actor", "delete_actor"]);
  assert.deepEqual(parseDescribe(JSON.stringify({ tools: [{ name: "x" }] })), { x: {} });
  assert.deepEqual(parseDescribe("Error: nope"), {});
  assert.deepEqual(parseDescribe("[1]"), {});
});

test("parseToolsetNames reads the names of the listing's lines", () => {
  assert.deepEqual(parseToolsetNames(LISTING), ["EditorTools", "unsloth_level_tools.LevelSaveTools"]);
  assert.deepEqual(parseToolsetNames(""), []);
});

test("fillOptional adds each optional property the call left out, its default or null", () => {
  const schema = JSON.parse(DESCRIBE).tools[0].inputSchema;
  assert.deepEqual(fillOptional(schema, { cls: "Cube" }), { cls: "Cube", rotation: null, label: "Actor" });
  assert.equal(fillOptional(schema, { cls: "Cube", rotation: {}, label: "x" }), null);
  assert.equal(fillOptional({}, {}), null);
});

test("repair fills a parameter Epic asks a default for and asks for a second call", async () => {
  const { describe } = describer();
  const args = { toolset_name: "EditorTools", tool_name: "spawn_actor", arguments: { cls: "Cube" } };
  const out = await repair({ args, result: 'Error: input param "rotation" needs a default value', cache: schemaCache(), describe });
  assert.deepEqual(out, { retry: { ...args, arguments: { cls: "Cube", rotation: null, label: "Actor" } }, hint: "" });
});

test("repair fills a missing optional parameter Epic reports as required by its schema Json", async () => {
  const { describe } = describer();
  const args = { toolset_name: "EditorTools", tool_name: "spawn_actor", arguments: { cls: "Cube" } };
  const out = await repair({ args, result: 'Error: input param "label" is required by the function input schema Json, but is missing', cache: schemaCache(), describe });
  assert.equal(out.retry.arguments.label, "Actor");
});

test("repair leaves a required parameter for the model to send", async () => {
  const { describe } = describer();
  const args = { toolset_name: "EditorTools", tool_name: "delete_actor", arguments: {} };
  assert.deepEqual(await repair({ args, result: 'Error: input param "name" is required by the function input schema Json, but is missing', cache: schemaCache(), describe }), { retry: null, hint: "" });
});

test("repair appends the server's toolsets to an unknown toolset's error", async () => {
  const { describe } = describer();
  const out = await repair({ args: { toolset_name: "Nope", tool_name: "x" }, result: "Error: Toolset 'Nope' not found", cache: schemaCache(), describe });
  assert.deepEqual(out, { retry: null, hint: "\nToolsets on this server: EditorTools, unsloth_level_tools.LevelSaveTools" });
});

test("repair appends the toolset's tools, sorted, to an unknown tool's error", async () => {
  const { describe } = describer();
  for (const result of ["Error: Unknown tool spawn", "Error: Tool 'spawn' not found"]) {
    const out = await repair({ args: { toolset_name: "EditorTools", tool_name: "spawn" }, result, cache: schemaCache(), describe });
    assert.deepEqual(out, { retry: null, hint: "\nTools in EditorTools: delete_actor, spawn_actor" });
  }
});

test("repair does nothing for a success, another error, or a toolset it cannot describe", async () => {
  const { describe, calls } = describer();
  const cache = schemaCache();
  assert.deepEqual(await repair({ args: { toolset_name: "EditorTools", tool_name: "x" }, result: "done", cache, describe }), { retry: null, hint: "" });
  assert.deepEqual(await repair({ args: { toolset_name: "EditorTools", tool_name: "x" }, result: "Error: the level is locked", cache, describe }), { retry: null, hint: "" });
  assert.deepEqual(await repair({ args: { toolset_name: "Other", tool_name: "x" }, result: "Error: Unknown tool x", cache, describe }), { retry: null, hint: "" });
  assert.deepEqual(await repair({ args: { tool_name: "x" }, result: "Error: Unknown tool x", cache, describe }), { retry: null, hint: "" });
  assert.deepEqual(calls, [["describe_toolset", { toolset_name: "Other" }]]);
});

test("the cache keeps a toolset's schemas and the toolset names for five minutes", async () => {
  const { describe, calls } = describer();
  let now = 0;
  const cache = schemaCache({ now: () => now });
  await cache.schemas("EditorTools", describe);
  await cache.toolsets(describe);
  now = SCHEMA_TTL_MS - 1;
  await cache.schemas("EditorTools", describe);
  await cache.toolsets(describe);
  assert.equal(calls.length, 2);
  now = SCHEMA_TTL_MS;
  await cache.schemas("EditorTools", describe);
  await cache.toolsets(describe);
  assert.equal(calls.length, 4);
});

test("the cache does not keep an answer that lists nothing", async () => {
  const { describe, calls } = describer();
  const cache = schemaCache({ now: () => 0 });
  await cache.schemas("Missing", describe);
  await cache.schemas("Missing", describe);
  assert.equal(calls.length, 2);
});

test("callTool splits the name before the call and sends the filled arguments once more after it fails", async () => {
  const { describe } = describer();
  const sent = [];
  const invoke = async (args) => {
    sent.push(args);
    return sent.length === 1 ? { text: 'Error: input param "rotation" needs a default value' } : { text: "spawned" };
  };
  const out = await callTool({ args: { tool_name: "EditorTools.spawn_actor", arguments: { cls: "Cube" } }, invoke, describe, cache: schemaCache() });
  assert.deepEqual(sent, [
    { toolset_name: "EditorTools", tool_name: "spawn_actor", arguments: { cls: "Cube" } },
    { toolset_name: "EditorTools", tool_name: "spawn_actor", arguments: { cls: "Cube", rotation: null, label: "Actor" } },
  ]);
  assert.deepEqual(out, { outcome: { text: "spawned" }, args: sent[1], hint: "" });
});

test("callTool sends a second call at most once", async () => {
  const { describe } = describer();
  let count = 0;
  const invoke = async () => {
    count += 1;
    return { text: 'Error: input param "rotation" needs a default value' };
  };
  const out = await callTool({ args: { toolset_name: "EditorTools", tool_name: "spawn_actor", arguments: { cls: "Cube" } }, invoke, describe, cache: schemaCache() });
  assert.equal(count, 2);
  assert.equal(out.hint, "");
  assert.match(out.outcome.text, /needs a default value/);
});

test("callTool returns the hint of an unknown name with the outcome", async () => {
  const { describe } = describer();
  const out = await callTool({ args: { toolset_name: "Nope", tool_name: "x" }, invoke: async () => ({ text: "Error: Toolset 'Nope' not found" }), describe, cache: schemaCache() });
  assert.equal(out.hint, "\nToolsets on this server: EditorTools, unsloth_level_tools.LevelSaveTools");
});
