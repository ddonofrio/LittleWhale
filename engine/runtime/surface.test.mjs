import assert from "node:assert/strict";
import { test } from "node:test";
import { boundDefinitions, declarationsOf, DEFERS, LOADED, offered, registeredName, sameDefinitions, withDynamic, withParallelLimit } from "./surface.mjs";

const registered = [{ name: "read" }, { name: "write" }, { name: "edit" }, { name: "dsh_question" }];

test("the model is offered only the tools on the surface, in the surface's order", () => {
  const list = offered({ write: { from: "write" }, read: { from: "read" } }, registered);
  assert.deepEqual(list.map((entry) => [entry.id, entry.tool.name]), [["write", "write"], ["read", "read"]]);
});

test("a tool is offered under its library id, mapped to the name it is registered under", () => {
  const list = offered({ ask_user_question: { from: "dsh_question" } }, registered);
  assert.deepEqual(list.map((entry) => [entry.id, entry.tool.name]), [["ask_user_question", "dsh_question"]]);
});

test("a surface tool that nothing registered is not offered", () => {
  assert.deepEqual(offered({ glob: { from: "glob" } }, registered), []);
});

test("a call by library id runs the registered tool; any other call runs nothing", () => {
  const surface = { read: { from: "read" }, ask_user_question: { from: "dsh_question" } };
  assert.equal(registeredName(surface, "read"), "read");
  assert.equal(registeredName(surface, "ask_user_question"), "dsh_question");
  assert.equal(registeredName(surface, "edit"), undefined);
  assert.equal(registeredName(surface, "dsh_question"), undefined);
  assert.equal(registeredName(surface, "constructor"), undefined);
});

test("bound definitions keep a tool registered under its library id, and show another under its library id", () => {
  const dsh = { name: "dsh_question", description: "Ask.", execute() { return this.name; } };
  const read = { name: "read" };
  const bound = boundDefinitions({ read: { from: "read" }, ask_user_question: { from: "dsh_question" } }, [read, dsh, { name: "glob" }]);
  assert.equal(bound[0], read);
  assert.equal(bound[1].name, "ask_user_question");
  assert.equal(bound[1].description, "Ask.");
  assert.equal(bound[1].execute(), "ask_user_question");
  assert.equal(dsh.name, "dsh_question");
});

test("two bindings are the same when they name the same tools from the same definitions", () => {
  const surface = { read: { from: "read" }, ask: { from: "dsh_question" } };
  const registered = [{ name: "read" }, { name: "dsh_question" }];
  assert.ok(sameDefinitions(boundDefinitions(surface, registered), boundDefinitions(surface, registered)));
  assert.ok(!sameDefinitions(boundDefinitions(surface, registered), boundDefinitions(surface, [{ name: "read" }, { name: "dsh_question" }])));
  assert.ok(!sameDefinitions(boundDefinitions(surface, registered), boundDefinitions({ read: { from: "read" } }, registered)));
});

test("an agent's limit on calls at once replaces the loop's, and none keeps it", () => {
  assert.deepEqual(withParallelLimit({ calls: [], maxParallelToolCalls: 10 }, 2), { calls: [], maxParallelToolCalls: 2 });
  const input = { calls: [], maxParallelToolCalls: 10 };
  assert.equal(withParallelLimit(input, undefined), input);
});

test("tools registered under a dynamic prefix join the surface under their own names, sorted, after the listed tools", () => {
  const visible = [{ name: "read" }, { name: "mcp__b__two" }, { name: "mcp__a__one" }, { name: "other" }];
  const surface = withDynamic({ read: { from: "read" } }, [{ prefix: "mcp__a__", label: "[a] " }, { prefix: "mcp__b__" }], visible);
  assert.deepEqual(surface, { read: { from: "read" }, mcp__a__one: { from: "mcp__a__one", label: "[a] " }, mcp__b__two: { from: "mcp__b__two" } });
  assert.equal(registeredName(surface, "mcp__b__two"), "mcp__b__two");
  assert.equal(registeredName(surface, "other"), undefined);
  assert.deepEqual(offered(surface, visible).map((entry) => entry.id), ["read", "mcp__a__one", "mcp__b__two"]);
});

test("without dynamic prefixes the surface is unchanged", () => {
  const surface = { read: { from: "read" } };
  assert.equal(withDynamic(surface, [], [{ name: "mcp__a__one" }]), surface);
  assert.equal(withDynamic(surface, undefined, [{ name: "mcp__a__one" }]), surface);
});

test("a visible surface tool that defers a prefix hides its tools until a loaded copy is registered", () => {
  const search = { name: "mcp_tool_search", [DEFERS]: ["mcp__a__"] };
  const dynamic = [{ prefix: "mcp__a__" }, { prefix: "mcp__b__" }];
  const surface = { mcp_tool_search: { from: "mcp_tool_search" } };
  const hidden = withDynamic(surface, dynamic, [search, { name: "mcp__a__one" }, { name: "mcp__b__two" }]);
  assert.deepEqual(Object.keys(hidden), ["mcp_tool_search", "mcp__b__two"]);
  const loaded = withDynamic(surface, dynamic, [search, { name: "mcp__a__one", [LOADED]: true }, { name: "mcp__a__three" }]);
  assert.deepEqual(Object.keys(loaded), ["mcp_tool_search", "mcp__a__one"]);
  // A deferring tool the agent was not given defers nothing.
  assert.deepEqual(Object.keys(withDynamic({}, dynamic, [search, { name: "mcp__a__one" }])), ["mcp__a__one"]);
});

test("an executor's schemas are declared by name, detached, with the fields the prompt registry gives", () => {
  const schemas = [{ parameters: { type: "object" }, name: "write", description: "Writes." }, { name: "Read", description: "Reads.", parameters: {}, deferLoading: true, extra: 1 }];
  const declared = declarationsOf(schemas);
  assert.equal(JSON.stringify(declared), '[{"name":"Read","description":"Reads.","parameters":{},"deferLoading":true},{"name":"write","description":"Writes.","parameters":{"type":"object"}}]');
  assert.notEqual(declared[1].parameters, schemas[0].parameters);
});
