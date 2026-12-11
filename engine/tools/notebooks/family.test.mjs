import assert from "node:assert/strict";
import { test } from "node:test";
import { problemsOfFamily } from "../../definition/options.mjs";
import notebooks, { PLUGIN } from "./family.mjs";
import { EDIT_DESCRIPTION, EXECUTE_DESCRIPTION, invalidArgumentsText, READ_DESCRIPTION } from "./texts.mjs";

test("the notebooks family is a sound declaration, and notebook_execute needs Jupyter", () => {
  assert.deepEqual(problemsOfFamily(notebooks), []);
  assert.deepEqual(notebooks.tools.map((tool) => tool.id), ["notebook_read", "notebook_edit", "notebook_execute"]);
  assert.deepEqual(notebooks.tools[2].needs, { binary: "jupyter" });
  assert.deepEqual(notebooks.tools.map((tool) => tool.readOnly), [true, false, false]);
});

test("the tools an agent has are registered by one plugin in its preset", () => {
  const out = notebooks.compile({ tools: ["notebook_read", "notebook_edit"], paths: { environment: "/env" } });
  assert.deepEqual(out.preset, [{ id: "littlewhale-notebooks", name: PLUGIN, config: { environment: "/env", tools: ["notebook_read", "notebook_edit"] } }]);
  assert.deepEqual(out.surface, { notebook_read: { from: "notebook_read" }, notebook_edit: { from: "notebook_edit" } });
});

test("the descriptions are Kilo's, with the editor's words replaced by what the tools do", () => {
  assert.equal(READ_DESCRIPTION, "Read a Jupyter notebook (.ipynb file) using a request-directory-relative path or a safe absolute path inside that directory. Returns an opaque content revision for edits; outputs are omitted unless include_outputs is true. Use notebook_edit to create a notebook or change its cells, and notebook_execute to run a cell and generate its outputs.");
  assert.match(EDIT_DESCRIPTION, /^Insert, replace, delete, or create cells in a Jupyter notebook \(\.ipynb file\)\. .* Saves the notebook file\.$/);
  assert.doesNotMatch(EDIT_DESCRIPTION + EXECUTE_DESCRIPTION, /VS Code|dirty|kernel picker/);
  assert.match(EXECUTE_DESCRIPTION, /keeps its variables between calls/);
  assert.equal(invalidArgumentsText("notebook_edit", "x"), "The notebook_edit tool was called with invalid arguments: x.\nPlease rewrite the input so it satisfies the expected schema.");
});
