import assert from "node:assert/strict";
import { test } from "node:test";
import { problemsOfFamily } from "../../definition/options.mjs";
import files, { PLUGIN } from "./family.mjs";
import askUser from "../ask-user/family.mjs";

test("the files and ask-user families are sound declarations", () => {
  assert.deepEqual(problemsOfFamily(files), []);
  assert.deepEqual(problemsOfFamily(askUser), []);
});

test("an agent's file tools mount tool-fs with only those tools on", () => {
  const out = files.compile({ tools: ["read", "write"] });
  assert.deepEqual(out.preset, [{ id: "tool-fs", name: "@deepseek-ai/dsh-tool-fs", config: { read: true, readImage: false, write: true, edit: false, applyPatch: false } }]);
  assert.deepEqual(out.surface, { read: { from: "read" }, write: { from: "write" } });
});

test("glob or grep mounts tool-fs-search, and no tool-fs when no fs tool is asked for", () => {
  const out = files.compile({ tools: ["grep"] });
  assert.deepEqual(out.preset, [{ id: "tool-fs-search", name: "@deepseek-ai/dsh-tool-fs-search", config: { sampleOverCapGlobResults: false } }]);
});

test("glob or grep mounts the root plugin that keeps a listing to the project and answers a search with no file to search", () => {
  assert.deepEqual(files.compile({ tools: ["grep"] }).root, [{ id: "littlewhale-files", name: PLUGIN }]);
  assert.deepEqual(files.compile({ tools: ["glob"] }).root, [{ id: "littlewhale-files", name: PLUGIN }]);
  assert.equal(files.compile({ tools: ["read", "write"] }).root, undefined);
});

test("ask_user_question needs a client that answers questions", () => {
  assert.deepEqual(askUser.tools[0].needs, { client: "questions" });
  assert.deepEqual(askUser.compile({ tools: ["ask_user_question"] }).surface, { ask_user_question: { from: "ask_user_question" } });
});
