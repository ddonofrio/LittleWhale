// A Jupyter notebook (an `.ipynb` file, nbformat 4) as Kilo Code's notebook tools see it, as plain functions: its
// cells in Kilo's shape, the content revision that guards edits, one cell edit, the outputs a run wrote, and how a
// result is rendered for the model. Ported from Kilo Code (MIT, commit 7c44bcc): the shapes, limits, and error codes
// of packages/opencode/src/kilocode/notebook/protocol.ts and the rendering of src/kilocode/tool/notebook-host.ts.
// Kilo's VS Code extension, which computes these from the editor's live notebook, is not vendored; here they are
// computed from the file, as the scouts' report describes (content revision: "content:" and a SHA-256 over each
// cell's kind, language, and source). Reading and writing the file is plugin.mjs's.
import { createHash } from "node:crypto";

/** The rendered result's limit in characters, and the preview kept past it (notebook-host.ts `LIMIT`, `render`). */
export const RENDER_LIMIT = 20_000;
export const RENDER_PREVIEW = 3_000;

/**
 * The extension's limits on what a read returns (the scouts' report of Kilo's extension; protocol.ts bounds the
 * cells at 2,000 and the outputs of a cell at 100).
 */
export const LIMITS = {
  cells: 2_000,
  outputsPerCell: 100,
  sourceBytes: 64 * 1024,
  totalSourceBytes: 256 * 1024,
  outputBytes: 64 * 1024,
  totalOutputBytes: 256 * 1024,
  /** protocol.ts: `Output.message` and `Output.stack`. */
  message: 10_000,
  stack: 50_000,
};

/** The largest source an edit may write (notebook-host.ts `Source`, 200,000 characters). */
export const MAX_SOURCE = 200_000;

/** A notebook `create` writes: nbformat 4 with no cells and a Python kernel. */
export const EMPTY_NOTEBOOK = {
  cells: [],
  metadata: {
    kernelspec: { display_name: "Python 3", language: "python", name: "python3" },
    language_info: { name: "python" },
  },
  nbformat: 4,
  nbformat_minor: 5,
};

/** VS Code's MIME types for a cell's streams and errors, which Kilo's outputs carry. */
export const STDOUT_MIME = "application/vnd.code.notebook.stdout";
export const STDERR_MIME = "application/vnd.code.notebook.stderr";
export const ERROR_MIME = "application/vnd.code.notebook.error";

/**
 * A Kilo notebook error: a code of protocol.ts `ErrorCode` and a sentence for the model, which reads them as
 * `<code>: <sentence>` so the code the tool descriptions name (`stale_revision`) is in the text.
 */
export class NotebookError extends Error {
  /**
   * @param {string} code
   * @param {string} message
   * @param {{ currentRevision?: string, index?: number }} [extra]
   */
  constructor(code, message, extra = {}) {
    super(`${code}: ${message}`);
    this.name = "NotebookError";
    this.code = code;
    Object.assign(this, extra);
  }
}

/** A cell's source as one string, as nbformat may store it as a list of lines. */
export function sourceOf(cell) {
  return Array.isArray(cell?.source) ? cell.source.join("") : typeof cell?.source === "string" ? cell.source : "";
}

/**
 * The parsed notebook, or a NotebookError `unsupported` when the text is not nbformat 4.
 * @param {string} text
 * @returns {{ cells: object[], metadata: object, nbformat: number, nbformat_minor: number }}
 */
export function parseNotebook(text) {
  let value;
  try {
    value = JSON.parse(text);
  } catch {
    throw new NotebookError("unsupported", "The file is not a Jupyter notebook: it is not valid JSON.");
  }
  if (!value || typeof value !== "object" || !Array.isArray(value.cells)) throw new NotebookError("unsupported", "The file is not a Jupyter notebook: it has no list of cells.");
  if (value.nbformat !== undefined && value.nbformat < 4) throw new NotebookError("unsupported", `The notebook is nbformat ${value.nbformat}; only nbformat 4 notebooks are supported.`);
  return value;
}

/** The notebook's own language: its language_info, else its kernel's, else python. */
export function notebookLanguage(notebook) {
  return notebook?.metadata?.language_info?.name ?? notebook?.metadata?.kernelspec?.language ?? "python";
}

/** A cell's kind and language as Kilo names them: code (raw cells too, as VS Code shows them) or markdown. */
export function kindOf(notebook, cell) {
  if (cell.cell_type === "markdown") return { kind: "markdown", language: "markdown" };
  if (cell.cell_type === "raw") return { kind: "code", language: "raw" };
  return { kind: "code", language: cell.metadata?.vscode?.languageId ?? notebookLanguage(notebook) };
}

/**
 * The notebook's content revision: "content:" and a SHA-256 over each cell's kind, language, and source, so
 * outputs and metadata do not change it.
 * @param {object} notebook
 * @returns {string}
 */
export function revisionOf(notebook) {
  const prints = notebook.cells.map((cell) => {
    const { kind, language } = kindOf(notebook, cell);
    return [kind, language, sourceOf(cell)];
  });
  return `content:${createHash("sha256").update(JSON.stringify(prints)).digest("hex")}`;
}

/** Text cut to a number of UTF-8 bytes, and whether it was cut. */
function cutBytes(text, bytes) {
  const buffer = Buffer.from(text, "utf8");
  if (buffer.length <= bytes) return { text, cut: false };
  return { text: buffer.subarray(0, bytes).toString("utf8").replace(/�+$/, ""), cut: true };
}

/** ANSI escape sequences, which tracebacks carry. */
// eslint-disable-next-line no-control-regex
const ANSI = /\u001b\[[0-9;]*[A-Za-z]/g;

/** Whether a MIME type is text a model can read (Kilo keeps only text and error outputs). */
export function isTextMime(mime) {
  return mime.startsWith("text/") || mime === "application/json" || mime === STDOUT_MIME || mime === STDERR_MIME;
}

/**
 * The outputs of one nbformat code cell in Kilo's shape: streams as stdout and stderr, each text MIME type of a
 * result or display, errors with name, message, and stack; any other MIME type as `{ mime, omitted: true }`.
 * @param {object[]} outputs
 * @returns {{ mime: string, text?: string, name?: string, message?: string, stack?: string, omitted?: boolean }[]}
 */
export function kiloOutputs(outputs = []) {
  const found = [];
  for (const output of outputs) {
    if (output.output_type === "stream") {
      found.push({ mime: output.name === "stderr" ? STDERR_MIME : STDOUT_MIME, text: sourceOf({ source: output.text }) });
    } else if (output.output_type === "error") {
      const stack = (output.traceback ?? []).join("\n").replace(ANSI, "");
      found.push({ mime: ERROR_MIME, name: String(output.ename ?? "Error").slice(0, 500), message: String(output.evalue ?? "").slice(0, LIMITS.message), stack: stack.slice(0, LIMITS.stack) });
    } else if (output.output_type === "execute_result" || output.output_type === "display_data") {
      for (const [mime, value] of Object.entries(output.data ?? {})) {
        if (isTextMime(mime)) found.push({ mime, text: typeof value === "string" || Array.isArray(value) ? sourceOf({ source: value }) : JSON.stringify(value) });
        else found.push({ mime, omitted: true });
      }
    }
  }
  return found;
}

/**
 * Outputs held to the extension's limits: at most 100, each text at most 64 KiB, and 256 KiB in all.
 * @param {ReturnType<typeof kiloOutputs>} outputs
 * @param {{ total: number }} budget  the bytes of outputs left, shared across cells
 * @returns {{ outputs: ReturnType<typeof kiloOutputs>, truncated: boolean }}
 */
export function boundOutputs(outputs, budget) {
  let truncated = outputs.length > LIMITS.outputsPerCell;
  const kept = [];
  for (const output of outputs.slice(0, LIMITS.outputsPerCell)) {
    if (output.text === undefined) {
      kept.push(output);
      continue;
    }
    const room = Math.max(0, Math.min(LIMITS.outputBytes, budget.total));
    const { text, cut } = cutBytes(output.text, room);
    budget.total -= Buffer.byteLength(text, "utf8");
    kept.push(cut ? { ...output, text, truncated: true } : output);
    truncated ||= cut;
  }
  return { outputs: kept, truncated };
}

/**
 * One cell in Kilo's shape, its outputs included when asked.
 * @param {object} notebook
 * @param {number} index
 * @param {{ outputs?: boolean, budget?: { total: number } }} [options]
 * @returns {{ cell: object, truncated: boolean }}
 */
export function cellView(notebook, index, { outputs = false, budget = { total: LIMITS.totalOutputBytes } } = {}) {
  const cell = notebook.cells[index];
  const { kind, language } = kindOf(notebook, cell);
  const view = { index, kind, language, source: sourceOf(cell) };
  let truncated = false;
  if (cell.cell_type === "code" && Number.isInteger(cell.execution_count)) {
    view.execution = { order: cell.execution_count, success: !(cell.outputs ?? []).some((output) => output.output_type === "error") };
  }
  if (outputs && cell.cell_type === "code") {
    const bounded = boundOutputs(kiloOutputs(cell.outputs), budget);
    view.outputs = bounded.outputs;
    truncated = bounded.truncated;
  }
  return { cell: view, truncated };
}

/**
 * What `notebook_read` returns: the path, the revision, and the cells, held to the extension's limits.
 * @param {object} notebook
 * @param {{ path: string, includeOutputs: boolean }} input
 * @returns {{ operation: "read", path: string, revision: string, cells: object[], truncated?: boolean }}
 */
export function readResult(notebook, { path, includeOutputs }) {
  let truncated = notebook.cells.length > LIMITS.cells;
  let sources = LIMITS.totalSourceBytes;
  const budget = { total: LIMITS.totalOutputBytes };
  const cells = [];
  for (let index = 0; index < Math.min(notebook.cells.length, LIMITS.cells); index += 1) {
    const { cell, truncated: cut } = cellView(notebook, index, { outputs: includeOutputs, budget });
    const source = cutBytes(cell.source, Math.max(0, Math.min(LIMITS.sourceBytes, sources)));
    sources -= Buffer.byteLength(source.text, "utf8");
    if (source.cut) cell.source = source.text;
    truncated ||= cut || source.cut;
    cells.push(cell);
  }
  return { operation: "read", path, revision: revisionOf(notebook), cells, ...(truncated ? { truncated: true } : {}) };
}

/**
 * Check a revision a call passed against the notebook's.
 * @param {object} notebook
 * @param {string} expected
 * @throws {NotebookError} `stale_revision`, with the current revision
 */
export function checkRevision(notebook, expected) {
  const current = revisionOf(notebook);
  if (expected !== current) throw new NotebookError("stale_revision", staleText(current), { currentRevision: current });
}

/**
 * Sent when the revision a call passed is not the notebook's (Kilo's code `stale_revision`; the extension's own
 * words are not vendored, so the sentence is LittleWhale's, after the tool description's advice).
 * @param {string} current
 * @returns {string}
 */
export function staleText(current) {
  return `the notebook changed since that revision; its current revision is ${current}. Read it again with notebook_read before changing or running a cell; never blindly retry an index-based edit.`;
}

/** A new nbformat cell of a kind, with its source and, when it differs from the notebook's, its language. */
function newCell(notebook, { kind, language, source }) {
  const metadata = kind === "code" && language && language !== notebookLanguage(notebook) ? { vscode: { languageId: language } } : {};
  if (kind === "markdown") return { cell_type: "markdown", metadata, source };
  return { cell_type: "code", execution_count: null, metadata, outputs: [], source };
}

/**
 * Apply one edit to a notebook, in place: insert before `index` (which may be the cell count), replace or delete
 * the cell at `index`. Outputs of a replaced code cell are cleared, as a new cell has none.
 * @param {object} notebook
 * @param {{ action: "insert" | "replace" | "delete", index: number, kind?: string, language?: string, source?: string }} edit
 * @returns {number | null}  the index of the inserted or replaced cell, null after a delete
 * @throws {NotebookError} `invalid_cell` for an index out of range
 */
export function applyEdit(notebook, edit) {
  const count = notebook.cells.length;
  const limit = edit.action === "insert" ? count : count - 1;
  if (!Number.isInteger(edit.index) || edit.index < 0 || edit.index > limit) {
    throw new NotebookError("invalid_cell", invalidIndexText(edit.index, count, edit.action), { index: edit.index });
  }
  if (edit.action === "delete") {
    notebook.cells.splice(edit.index, 1);
    return null;
  }
  const cell = newCell(notebook, edit);
  if (edit.action === "insert") notebook.cells.splice(edit.index, 0, cell);
  else notebook.cells[edit.index] = cell;
  return edit.index;
}

/**
 * Sent when a cell index is out of range (Kilo's code `invalid_cell`; LittleWhale's sentence).
 * @param {number} index
 * @param {number} count
 * @param {string} action
 * @returns {string}
 */
export function invalidIndexText(index, count, action) {
  const range = action === "insert" ? `0 to ${count}` : count ? `0 to ${count - 1}` : "none: the notebook has no cells";
  return `cell index ${index} is out of range for ${action}; the notebook has ${count} cell${count === 1 ? "" : "s"}, so valid indexes are ${range}.`;
}

/**
 * The nbformat outputs of one run, from the kernel's messages: streams of one name joined, `clear_output` clearing
 * what came before.
 * @param {{ msg_type: string, content: object }[]} messages
 * @param {number | null} executionCount
 * @returns {object[]}
 */
export function outputsOfMessages(messages, executionCount) {
  let outputs = [];
  for (const { msg_type: type, content } of messages) {
    if (type === "clear_output") outputs = [];
    else if (type === "stream") {
      const last = outputs.at(-1);
      if (last?.output_type === "stream" && last.name === content.name) last.text += content.text;
      else outputs.push({ output_type: "stream", name: content.name, text: content.text });
    } else if (type === "display_data") outputs.push({ output_type: "display_data", data: content.data ?? {}, metadata: content.metadata ?? {} });
    else if (type === "execute_result") outputs.push({ output_type: "execute_result", data: content.data ?? {}, metadata: content.metadata ?? {}, execution_count: executionCount });
    else if (type === "error") outputs.push({ output_type: "error", ename: content.ename, evalue: content.evalue, traceback: content.traceback ?? [] });
  }
  return outputs;
}

/**
 * A notebook as nbformat writes it: one-space indentation and a final newline.
 * @param {object} notebook
 * @returns {string}
 */
export function serializeNotebook(notebook) {
  return `${JSON.stringify(notebook, null, 1)}\n`;
}

/**
 * The model-facing text of a result: its JSON, or past 20,000 characters a preview of its first 3,000 with how much
 * was left out (notebook-host.ts `render`, which also drops `requestPath`).
 * @param {object} value
 * @returns {string}
 */
export function render(value) {
  const text = JSON.stringify(value, (key, item) => (key === "requestPath" ? undefined : item), 2);
  if (text.length <= RENDER_LIMIT) return text;
  const preview = text.slice(0, RENDER_PREVIEW);
  return JSON.stringify({ truncated: true, omittedCharacters: text.length - preview.length, preview }, null, 2);
}
