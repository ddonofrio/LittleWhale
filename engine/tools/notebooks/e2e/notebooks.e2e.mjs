// The notebooks family through the public API: reading a notebook and its outputs, editing and creating one,
// running a cell and keeping the kernel's variables, the errors each tool reports, the environment's boundary, and
// notebook_execute on a machine without Jupyter. Runs of cells use a stand-in for ipykernel's in-process kernel
// (fake_manager.py), placed in the environment, and a `jupyter` script on the PATH that names this machine's Python:
// they test the engine's side of the kernel protocol; a real Jupyter kernel is tested by hand (README.md).
import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { call, covers, harness, say, test, toolNames, toolResults } from "../../../testing/index.mjs";
import { findProgram } from "../../code/python-plugin.mjs";
import { EMPTY_NOTEBOOK, revisionOf, serializeNotebook } from "../notebook.mjs";

/** A notebook of a markdown title and a code cell that ran once. */
const SAMPLE = {
  cells: [
    { cell_type: "markdown", metadata: {}, source: "# Whales" },
    {
      cell_type: "code", execution_count: 1, metadata: {}, source: "print('hello')",
      outputs: [{ output_type: "stream", name: "stdout", text: "hello\n" }, { output_type: "display_data", data: { "image/png": "iVBOR" }, metadata: {} }],
    },
  ],
  metadata: { kernelspec: { name: "python3", language: "python" }, language_info: { name: "python" } },
  nbformat: 4,
  nbformat_minor: 5,
};
const REVISION = revisionOf(SAMPLE);

/** A notebook of the given code cells, never run. */
function codeNotebook(...sources) {
  return { ...SAMPLE, cells: sources.map((source) => ({ cell_type: "code", execution_count: null, metadata: {}, outputs: [], source })) };
}

/** Each tool result the lead's model read, in order. */
const resultsOf = (h) => h.requests().slice(1).map((request) => toolResults(request).at(-1));

/** A harness whose lead has the notebook tools, makes the calls given, then answers. */
function run(t, steps, spec = {}) {
  return harness(t, { agents: [{ tools: ["notebook_read", "notebook_edit"] }], script: [...steps, say("Done.")], ...spec, files: { "a.ipynb": serializeNotebook(SAMPLE), ...spec.files } });
}

/** A folder outside the environment holding a notebook. */
function outside(t) {
  const folder = mkdtempSync(join(tmpdir(), "lw-notebook-away-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const path = join(folder, "far.ipynb");
  writeFileSync(path, serializeNotebook(SAMPLE));
  return path;
}

const python = findProgram(["python3", "python"]);
const noPython = !python && "no Python on this machine";

/** The stand-in kernel, as files of the environment. */
const FAKE_KERNEL = {
  "ipykernel/__init__.py": "",
  "ipykernel/inprocess/__init__.py": "",
  "ipykernel/inprocess/manager.py": readFileSync(new URL("./fake_manager.py", import.meta.url), "utf8"),
};

/**
 * Open a harness with a `jupyter` script naming this machine's Python on the PATH, so notebook_execute is offered,
 * and the lead given notebook_execute.
 */
async function withJupyter(t, steps, spec = {}) {
  const bin = mkdtempSync(join(tmpdir(), "lw-jupyter-bin-"));
  t.after(() => rmSync(bin, { recursive: true, force: true }));
  writeFileSync(join(bin, "jupyter"), `#!${python}\nimport sys\nsys.exit(0)\n`);
  chmodSync(join(bin, "jupyter"), 0o755);
  const path = process.env.PATH;
  process.env.PATH = `${bin}${delimiter}${path}`;
  try {
    return await run(t, steps, { agents: [{ tools: ["notebook_read", "notebook_execute"] }], ...spec, files: { ...FAKE_KERNEL, ...spec.files } });
  } finally {
    process.env.PATH = path;
  }
}

test("notebook_read returns the cells and the revision, outputs left out", async (t) => {
  covers(t, "tool.notebook_read:valid");
  const h = await run(t, [call("notebook_read", { path: "a.ipynb" })]);
  await h.send("Read it.");
  const result = JSON.parse(h.lastToolResult().text);
  assert.equal(result.operation, "read");
  assert.equal(result.revision, REVISION);
  assert.deepEqual(result.cells.map((cell) => [cell.kind, cell.source, cell.outputs]), [["markdown", "# Whales", undefined], ["code", "print('hello')", undefined]]);
});

test("notebook_read with include_outputs returns text outputs and marks the others omitted", async (t) => {
  covers(t, "tool.notebook_read:outputs");
  const h = await run(t, [call("notebook_read", { path: "a.ipynb", include_outputs: true })]);
  await h.send("Read it.");
  const result = JSON.parse(h.lastToolResult().text);
  assert.deepEqual(result.cells[1].outputs, [{ mime: "application/vnd.code.notebook.stdout", text: "hello\n" }, { mime: "image/png", omitted: true }]);
});

test("notebook_read without a path, and with a path holding NUL, comes back as an error to correct", async (t) => {
  covers(t, "tool.notebook_read:invalid-arguments");
  const h = await run(t, [call("notebook_read", { include_outputs: true }), call("notebook_read", { path: "a\u0000.ipynb" })]);
  await h.send("Read it.");
  const [missing, nul] = resultsOf(h);
  assert.match(missing.text, /^Error: .*path/s);
  assert.equal(nul.text, "Error: The notebook_read tool was called with invalid arguments: Notebook path must be a request-directory-relative path or an absolute path inside the request directory.\nPlease rewrite the input so it satisfies the expected schema.");
});

test("notebook_read of a missing file is not_found, and of a file that is no notebook unsupported", async (t) => {
  covers(t, "tool.notebook_read:failure");
  const h = await run(t, [call("notebook_read", { path: "none.ipynb" }), call("notebook_read", { path: "notes.txt" })], { files: { "notes.txt": "plain text" } });
  await h.send("Read them.");
  const [missing, plain] = resultsOf(h);
  assert.match(missing.text, /^Error: not_found: the notebook .*none\.ipynb does not exist\. Create it with notebook_edit and action create, or check the path\.$/);
  assert.equal(plain.text, "Error: unsupported: The file is not a Jupyter notebook: it is not valid JSON.");
});

test("a notebook outside the environment is refused by the environment feature, to read and to edit", async (t) => {
  covers(t, "tool.notebook_read:boundary", "tool.notebook_edit:boundary");
  const far = outside(t);
  const h = await run(t, [call("notebook_read", { path: far }), call("notebook_edit", { path: far, action: "delete", index: 0, expected_revision: REVISION })], { features: ["environment"] });
  await h.send("Read it.");
  const [read, edit] = resultsOf(h);
  assert.match(read.text, /notebook_read was refused: .*far\.ipynb is outside this agent's folder/);
  assert.match(edit.text, /notebook_edit was refused: .*far\.ipynb is outside this agent's folder/);
  assert.equal(readFileSync(far, "utf8"), serializeNotebook(SAMPLE));
});

test("a notebook_read result past 20,000 characters becomes a preview with how much was left out", async (t) => {
  covers(t, "tool.notebook_read:limits");
  const big = { ...SAMPLE, cells: [{ cell_type: "markdown", metadata: {}, source: "w".repeat(30_000) }] };
  const h = await run(t, [call("notebook_read", { path: "big.ipynb" })], { files: { "big.ipynb": serializeNotebook(big) } });
  await h.send("Read it.");
  const result = JSON.parse(h.lastToolResult().text);
  assert.equal(result.truncated, true);
  assert.equal(result.preview.length, 3000);
  assert.ok(result.omittedCharacters > 27_000);
});

test("notebook_edit inserts a cell at the revision read, saves the file, and returns the new revision", async (t) => {
  covers(t, "tool.notebook_edit:valid");
  const h = await run(t, [call("notebook_edit", { path: "a.ipynb", action: "insert", index: 1, kind: "code", source: "x = 1", expected_revision: REVISION })]);
  await h.send("Insert.");
  const result = JSON.parse(h.lastToolResult().text);
  const saved = JSON.parse((await h.files())["a.ipynb"]);
  assert.deepEqual(saved.cells.map((cell) => cell.source), ["# Whales", "x = 1", "print('hello')"]);
  assert.equal(result.revision, revisionOf(saved));
  assert.deepEqual(result.cell, { index: 1, kind: "code", language: "python", source: "x = 1" });
});

test("notebook_edit creates an empty notebook, then fills it at the revision it returned", async (t) => {
  covers(t, "tool.notebook_edit:create");
  const h = await run(t, [
    call("notebook_edit", { path: "new.ipynb", action: "create" }),
    call("notebook_edit", { path: "new.ipynb", action: "insert", index: 0, kind: "markdown", source: "# New", expected_revision: revisionOf(EMPTY_NOTEBOOK) }),
  ]);
  await h.send("Create.");
  const [created, inserted] = resultsOf(h);
  assert.equal(JSON.parse(created.text).revision, revisionOf(EMPTY_NOTEBOOK));
  assert.doesNotMatch(inserted.text, /^Error/);
  assert.deepEqual(JSON.parse((await h.files())["new.ipynb"]).cells, [{ cell_type: "markdown", metadata: {}, source: "# New" }]);
});

test("notebook_edit replaces one cell and deletes another", async (t) => {
  covers(t, "tool.notebook_edit:delete");
  const replaced = structuredClone(SAMPLE);
  replaced.cells[0] = { cell_type: "markdown", metadata: {}, source: "# Orcas" };
  const h = await run(t, [
    call("notebook_edit", { path: "a.ipynb", action: "replace", index: 0, kind: "markdown", source: "# Orcas", expected_revision: REVISION }),
    call("notebook_edit", { path: "a.ipynb", action: "delete", index: 1, expected_revision: revisionOf(replaced) }),
  ]);
  await h.send("Change.");
  assert.deepEqual(JSON.parse((await h.files())["a.ipynb"]).cells, [{ cell_type: "markdown", metadata: {}, source: "# Orcas" }]);
});

test("notebook_edit without the fields its action needs is refused in Kilo's words", async (t) => {
  covers(t, "tool.notebook_edit:invalid-arguments");
  const h = await run(t, [call("notebook_edit", { path: "a.ipynb", action: "insert", index: 0, expected_revision: REVISION }), call("notebook_edit", { path: "a.ipynb", action: "delete", index: 0 })]);
  await h.send("Edit.");
  const [insert, remove] = resultsOf(h);
  assert.equal(insert.text, "Error: The notebook_edit tool was called with invalid arguments: the \"insert\" action requires \"kind\", \"source\", \"expected_revision\", and \"index\".\nPlease rewrite the input so it satisfies the expected schema.");
  assert.match(remove.text, /the "delete" action requires both "expected_revision" and "index"/);
});

test("notebook_edit at a stale revision, past the last cell, or creating over a file changes nothing", async (t) => {
  covers(t, "tool.notebook_edit:failure");
  const h = await run(t, [
    call("notebook_edit", { path: "a.ipynb", action: "delete", index: 0, expected_revision: "content:old" }),
    call("notebook_edit", { path: "a.ipynb", action: "delete", index: 5, expected_revision: REVISION }),
    call("notebook_edit", { path: "a.ipynb", action: "create" }),
  ]);
  await h.send("Edit.");
  const [stale, range, exists] = resultsOf(h);
  assert.equal(stale.text, `Error: stale_revision: the notebook changed since that revision; its current revision is ${REVISION}. Read it again with notebook_read before changing or running a cell; never blindly retry an index-based edit.`);
  assert.equal(range.text, "Error: invalid_cell: cell index 5 is out of range for delete; the notebook has 2 cells, so valid indexes are 0 to 1.");
  assert.match(exists.text, /^Error: already_exists: .*a\.ipynb already exists\. Read it with notebook_read instead of creating it\.$/);
  assert.equal((await h.files())["a.ipynb"], serializeNotebook(SAMPLE));
});

test("notebook_execute runs a cell in the notebook's kernel and saves its outputs into the file", { skip: noPython }, async (t) => {
  covers(t, "tool.notebook_execute:valid");
  const notebook = codeNotebook("print('spout')\n6 * 7");
  const h = await withJupyter(t, [call("notebook_execute", { path: "run.ipynb", index: 0, expected_revision: revisionOf(notebook) })], { files: { "run.ipynb": serializeNotebook(notebook) } });
  await h.send("Run it.");
  const result = JSON.parse(h.lastToolResult().text);
  assert.equal(result.status, "success");
  assert.deepEqual(result.outputs, [{ mime: "application/vnd.code.notebook.stdout", text: "spout\n" }, { mime: "text/plain", text: "42" }]);
  const saved = JSON.parse((await h.files())["run.ipynb"]).cells[0];
  assert.equal(saved.execution_count, 1);
  assert.deepEqual(saved.outputs, [{ output_type: "stream", name: "stdout", text: "spout\n" }, { output_type: "execute_result", data: { "text/plain": "42" }, metadata: {}, execution_count: 1 }]);
});

test("a second cell sees the variables the first one set, as one kernel runs both", { skip: noPython }, async (t) => {
  covers(t, "tool.notebook_execute:kernel-state");
  const notebook = codeNotebook("x = 41", "x + 1", "1 / 0");
  const revision = revisionOf(notebook);
  const h = await withJupyter(t, [0, 1, 2].map((index) => call("notebook_execute", { path: "run.ipynb", index, expected_revision: revision })), { files: { "run.ipynb": serializeNotebook(notebook) } });
  await h.send("Run them.");
  const [, second, third] = resultsOf(h).map((result) => JSON.parse(result.text));
  assert.deepEqual(second.outputs, [{ mime: "text/plain", text: "42" }]);
  assert.equal(third.status, "error");
  assert.equal(third.outputs[0].name, "ZeroDivisionError");
  assert.deepEqual(JSON.parse((await h.files())["run.ipynb"]).cells.map((cell) => cell.execution_count), [1, 2, 3]);
});

test("notebook_execute without a revision, or with a negative index, comes back as an error to correct", { skip: noPython }, async (t) => {
  covers(t, "tool.notebook_execute:invalid-arguments");
  const h = await withJupyter(t, [call("notebook_execute", { path: "a.ipynb", index: 1 }), call("notebook_execute", { path: "a.ipynb", index: -1, expected_revision: REVISION })]);
  await h.send("Run it.");
  const [missing, negative] = resultsOf(h);
  assert.match(missing.text, /^Error: .*expected_revision/s);
  assert.match(negative.text, /"index" must be a non-negative integer/);
});

test("notebook_execute at a stale revision, of a markdown cell, or without a kernel to start reports why", { skip: noPython }, async (t) => {
  covers(t, "tool.notebook_execute:failure");
  const h = await withJupyter(t, [
    call("notebook_execute", { path: "a.ipynb", index: 1, expected_revision: "content:old" }),
    call("notebook_execute", { path: "a.ipynb", index: 0, expected_revision: REVISION }),
    call("notebook_execute", { path: "sub/b.ipynb", index: 1, expected_revision: REVISION }),
  ], { files: { "sub/b.ipynb": serializeNotebook(SAMPLE) } });
  await h.send("Run them.");
  const [stale, markdown, noKernel] = resultsOf(h);
  assert.match(stale.text, /^Error: stale_revision: /);
  assert.equal(markdown.text, "Error: invalid_cell: cell 0 is a markdown cell; only code cells run.");
  // In sub/, the stand-in ipykernel of the environment's top folder is not importable.
  assert.match(noKernel.text, /^Error: no_kernel: no Jupyter kernel could be started for this notebook: ModuleNotFoundError: No module named 'ipykernel'/);
});

test("notebook_execute of a notebook outside the environment is refused by the environment feature", { skip: noPython }, async (t) => {
  covers(t, "tool.notebook_execute:boundary");
  const far = outside(t);
  const h = await withJupyter(t, [call("notebook_execute", { path: far, index: 1, expected_revision: REVISION })], { features: ["environment"] });
  await h.send("Run it.");
  assert.match(h.lastToolResult().text, /notebook_execute was refused: .*far\.ipynb is outside this agent's folder/);
});

test("notebook_execute is not offered where Jupyter is not on the PATH", async (t) => {
  covers(t, "tool.notebook_execute:unavailable");
  const path = process.env.PATH;
  process.env.PATH = dirname(process.execPath);
  let h;
  try {
    h = await harness(t, { agents: [{ tools: ["notebook_read", "notebook_execute"] }], script: [say("Done.")] });
  } finally {
    process.env.PATH = path;
  }
  await h.send("Hello.");
  assert.deepEqual(toolNames(h.requests()[0]), ["notebook_read"]);
  assert.deepEqual(h.node.notes, ["The tool notebook_execute is not offered to Lead: it needs the program jupyter, and this machine has none on its PATH."]);
});
