import assert from "node:assert/strict";
import { test } from "node:test";
import { problemsOfFamily } from "../../definition/options.mjs";
import files, { PLUGIN } from "./family.mjs";
import askUser from "../ask-user/family.mjs";

/** The family's rows for an agent with these tools, alone in its harness. */
const compile = (tools) => files.compile({ definition: { agents: [{ id: "lead", tools }] }, tools });

test("the files and ask-user families are sound declarations", () => {
  assert.deepEqual(problemsOfFamily(files), []);
  assert.deepEqual(problemsOfFamily(askUser), []);
});

test("an agent's file tools mount tool-fs with only those tools on", () => {
  const out = compile(["read", "write"]);
  assert.deepEqual(out.preset, [{ id: "tool-fs", name: "@deepseek-ai/dsh-tool-fs", config: { read: true, readImage: false, write: true, edit: false, applyPatch: false } }]);
  assert.deepEqual(out.surface, { read: { from: "read" }, write: { from: "write" } });
});

test("glob or grep mounts tool-fs-search, and no tool-fs when no fs tool is asked for", () => {
  const out = compile(["grep"]);
  assert.deepEqual(out.preset, [{ id: "tool-fs-search", name: "@deepseek-ai/dsh-tool-fs-search", config: { sampleOverCapGlobResults: false } }]);
});

test("read, glob, or grep mounts the root plugin, and the other file tools do not", () => {
  for (const tool of ["read", "glob", "grep"]) assert.deepEqual(compile([tool]).root?.map((row) => [row.id, row.name]), [["littlewhale-files", PLUGIN]]);
  assert.equal(compile(["write", "edit"]).root, undefined);
});

test("the root plugin's row names every agent that has grep, and is the same whichever agent gives it", () => {
  const definition = { agents: [{ id: "scout", tools: ["read", "grep"] }, { id: "writer", tools: ["read", "write"] }] };
  const rows = definition.agents.map(({ tools }) => files.compile({ definition, tools }).root);
  assert.deepEqual(rows[0], [{ id: "littlewhale-files", name: PLUGIN, config: { withGrep: ["lw-scout"] } }]);
  assert.deepEqual(rows[1], rows[0]);
});

test("ask_user_question needs a client that answers questions", () => {
  assert.deepEqual(askUser.tools[0].needs, { client: "questions" });
  assert.deepEqual(askUser.compile({ tools: ["ask_user_question"] }).surface, { ask_user_question: { from: "ask_user_question" } });
});
