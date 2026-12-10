import assert from "node:assert/strict";
import { test } from "node:test";
import { offered, registeredName } from "./surface.mjs";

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
