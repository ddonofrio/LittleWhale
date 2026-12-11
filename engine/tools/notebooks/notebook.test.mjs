import assert from "node:assert/strict";
import { test } from "node:test";
import {
  applyEdit, boundOutputs, cellView, checkRevision, EMPTY_NOTEBOOK, ERROR_MIME, kiloOutputs, LIMITS, NotebookError, outputsOfMessages, parseNotebook, readResult, render, RENDER_LIMIT, RENDER_PREVIEW,
  revisionOf, serializeNotebook, STDERR_MIME, STDOUT_MIME,
} from "./notebook.mjs";

/** A notebook of two cells: a markdown title and a code cell with a run's outputs. */
function sample() {
  return {
    cells: [
      { cell_type: "markdown", metadata: {}, source: ["# Whales\n", "Counting."] },
      {
        cell_type: "code", execution_count: 3, metadata: {}, source: "x = 41\nx + 1",
        outputs: [
          { output_type: "stream", name: "stdout", text: ["hello\n"] },
          { output_type: "execute_result", execution_count: 3, data: { "text/plain": "42", "image/png": "iVBOR" }, metadata: {} },
        ],
      },
    ],
    metadata: { kernelspec: { name: "python3", language: "python" }, language_info: { name: "python" } },
    nbformat: 4,
    nbformat_minor: 5,
  };
}

test("a notebook's cells read in Kilo's shape, sources joined, outputs left out unless asked", () => {
  const result = readResult(sample(), { path: "/env/a.ipynb", includeOutputs: false });
  assert.equal(result.operation, "read");
  assert.equal(result.path, "/env/a.ipynb");
  assert.match(result.revision, /^content:[0-9a-f]{64}$/);
  assert.deepEqual(result.cells, [
    { index: 0, kind: "markdown", language: "markdown", source: "# Whales\nCounting." },
    { index: 1, kind: "code", language: "python", source: "x = 41\nx + 1", execution: { order: 3, success: true } },
  ]);
});

test("outputs carry text and errors; other MIME types are marked omitted", () => {
  const { cell } = cellView(sample(), 1, { outputs: true });
  assert.deepEqual(cell.outputs, [{ mime: STDOUT_MIME, text: "hello\n" }, { mime: "text/plain", text: "42" }, { mime: "image/png", omitted: true }]);
  assert.deepEqual(kiloOutputs([{ output_type: "error", ename: "ValueError", evalue: "bad", traceback: ["\u001b[31mTraceback\u001b[0m", "ValueError: bad"] }, { output_type: "stream", name: "stderr", text: "warn" }]), [
    { mime: ERROR_MIME, name: "ValueError", message: "bad", stack: "Traceback\nValueError: bad" },
    { mime: STDERR_MIME, text: "warn" },
  ]);
});

test("outputs past the extension's limits are cut and marked truncated", () => {
  const big = "x".repeat(LIMITS.outputBytes + 10);
  const { outputs, truncated } = boundOutputs([{ mime: STDOUT_MIME, text: big }], { total: LIMITS.totalOutputBytes });
  assert.equal(truncated, true);
  assert.equal(outputs[0].text.length, LIMITS.outputBytes);
  assert.equal(outputs[0].truncated, true);
  const many = Array.from({ length: LIMITS.outputsPerCell + 1 }, () => ({ mime: STDOUT_MIME, text: "a" }));
  assert.equal(boundOutputs(many, { total: LIMITS.totalOutputBytes }).outputs.length, LIMITS.outputsPerCell);
});

test("the revision follows each cell's kind, language, and source, not its outputs", () => {
  const a = sample();
  const b = sample();
  b.cells[1].outputs = [];
  b.cells[1].execution_count = 9;
  assert.equal(revisionOf(a), revisionOf(b));
  b.cells[1].source = "x = 1";
  assert.notEqual(revisionOf(a), revisionOf(b));
});

test("a stale revision is refused with the current one", () => {
  const notebook = sample();
  assert.doesNotThrow(() => checkRevision(notebook, revisionOf(notebook)));
  assert.throws(() => checkRevision(notebook, "content:old"), (error) => {
    assert.ok(error instanceof NotebookError);
    assert.equal(error.code, "stale_revision");
    assert.equal(error.currentRevision, revisionOf(notebook));
    assert.equal(error.message, `stale_revision: the notebook changed since that revision; its current revision is ${revisionOf(notebook)}. Read it again with notebook_read before changing or running a cell; never blindly retry an index-based edit.`);
    return true;
  });
});

test("an insert, a replace, and a delete each change one cell", () => {
  const notebook = sample();
  assert.equal(applyEdit(notebook, { action: "insert", index: 2, kind: "code", source: "print(1)" }), 2);
  assert.deepEqual(notebook.cells[2], { cell_type: "code", execution_count: null, metadata: {}, outputs: [], source: "print(1)" });
  applyEdit(notebook, { action: "replace", index: 1, kind: "markdown", source: "Now text." });
  assert.deepEqual(notebook.cells[1], { cell_type: "markdown", metadata: {}, source: "Now text." });
  assert.equal(applyEdit(notebook, { action: "delete", index: 0 }), null);
  assert.deepEqual(notebook.cells.map((cell) => cell.source), ["Now text.", "print(1)"]);
  applyEdit(notebook, { action: "insert", index: 0, kind: "code", language: "r", source: "1" });
  assert.deepEqual(notebook.cells[0].metadata, { vscode: { languageId: "r" } });
});

test("an index out of range is invalid_cell, naming the valid indexes", () => {
  assert.throws(() => applyEdit(sample(), { action: "replace", index: 2, kind: "code", source: "" }), {
    code: "invalid_cell",
    message: "invalid_cell: cell index 2 is out of range for replace; the notebook has 2 cells, so valid indexes are 0 to 1.",
  });
  assert.throws(() => applyEdit({ cells: [] }, { action: "delete", index: 0 }), /valid indexes are none: the notebook has no cells/);
  assert.equal(applyEdit({ cells: [] }, { action: "insert", index: 0, kind: "markdown", source: "a" }), 0);
});

test("a file that is not nbformat 4 is unsupported", () => {
  assert.throws(() => parseNotebook("{"), { code: "unsupported" });
  assert.throws(() => parseNotebook("{\"a\":1}"), { code: "unsupported" });
  assert.throws(() => parseNotebook(JSON.stringify({ cells: [], nbformat: 3 })), /only nbformat 4/);
  assert.deepEqual(parseNotebook(serializeNotebook(EMPTY_NOTEBOOK)), EMPTY_NOTEBOOK);
});

test("a run's kernel messages become nbformat outputs, streams joined and clear_output honored", () => {
  const outputs = outputsOfMessages([
    { msg_type: "stream", content: { name: "stdout", text: "lost\n" } },
    { msg_type: "clear_output", content: { wait: false } },
    { msg_type: "stream", content: { name: "stdout", text: "a\n" } },
    { msg_type: "stream", content: { name: "stdout", text: "b\n" } },
    { msg_type: "execute_result", content: { data: { "text/plain": "3" }, metadata: {} } },
    { msg_type: "error", content: { ename: "E", evalue: "v", traceback: ["t"] } },
  ], 7);
  assert.deepEqual(outputs, [
    { output_type: "stream", name: "stdout", text: "a\nb\n" },
    { output_type: "execute_result", data: { "text/plain": "3" }, metadata: {}, execution_count: 7 },
    { output_type: "error", ename: "E", evalue: "v", traceback: ["t"] },
  ]);
});

test("a rendered result is its JSON without requestPath, or past the limit a preview of it", () => {
  assert.equal(render({ a: 1, requestPath: "x" }), "{\n  \"a\": 1\n}");
  const long = JSON.parse(render({ text: "y".repeat(RENDER_LIMIT) }));
  assert.equal(long.truncated, true);
  assert.equal(long.preview.length, RENDER_PREVIEW);
  assert.equal(long.omittedCharacters, JSON.stringify({ text: "y".repeat(RENDER_LIMIT) }, null, 2).length - RENDER_PREVIEW);
});
