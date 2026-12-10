import assert from "node:assert/strict";
import { test } from "node:test";
import { boundDefinitions, offered, registeredName, sameDefinitions, withParallelLimit } from "./surface.mjs";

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
