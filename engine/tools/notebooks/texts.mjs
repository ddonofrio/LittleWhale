// The notebooks family's model-facing texts. The descriptions are Kilo Code's (MIT, commit 7c44bcc), read from
// their prompt files under prompts/vendor/kilo/tools, with the words that describe VS Code's live editor replaced
// by what this port does: it reads and writes the `.ipynb` file, and runs cells in a Jupyter kernel it starts. The
// parameters are Kilo's (src/kilocode/tool/notebook-host.ts, src/kilocode/notebook/protocol.ts); the error
// sentences are LittleWhale's, as the extension that writes Kilo's is not vendored.
import { readFileSync } from "node:fs";
import { descriptionOf } from "../agents/texts.mjs";

/** The repository's root, which holds prompts/. */
const ROOT = new URL("../../../", import.meta.url);

/**
 * A Kilo description with its editor words replaced; each replaced text must be in it.
 * @param {string} file
 * @param {[string, string][]} replacements
 * @returns {string}
 */
export function adapted(file, replacements) {
  let text = descriptionOf(readFileSync(new URL(`prompts/vendor/kilo/tools/${file}`, ROOT), "utf8"));
  for (const [from, to] of replacements) {
    if (!text.includes(from)) throw new Error(`The description in ${file} no longer says "${from}"; update engine/tools/notebooks/texts.mjs.`);
    text = text.replace(from, to);
  }
  return text;
}

export const READ_DESCRIPTION = adapted("notebook-read.md", [["a live, possibly unsaved VS Code notebook", "a Jupyter notebook (.ipynb file)"]]);

export const EDIT_DESCRIPTION = adapted("notebook-edit.md", [
  ["in a live VS Code notebook", "in a Jupyter notebook (.ipynb file)"],
  ["Leaves the document dirty.", "Saves the notebook file."],
]);

export const EXECUTE_DESCRIPTION = adapted("notebook-execute.md", [
  ["in a live VS Code notebook", "in a Jupyter notebook (.ipynb file)"],
  [
    "Execution requires a kernel already selected by the user; the tool never reveals the notebook or opens a kernel picker.",
    "The cell runs in the notebook's own Python kernel, which keeps its variables between calls; its outputs are saved into the notebook.",
  ],
]);

/** Kilo's `Path` description (protocol.ts). */
const PATH = "Notebook path relative to the request directory, or an absolute path that resolves inside the request directory";

/** Kilo's `Revision` description (notebook-host.ts). */
const REVISION = "Opaque content revision returned by notebook_read or the previous successful notebook_edit";

export const READ_PARAMETERS = {
  path: { type: "string", required: true, description: PATH },
  include_outputs: { type: "boolean", description: "Include bounded text and error outputs. Defaults to false." },
};

export const EDIT_PARAMETERS = {
  path: { type: "string", required: true, description: PATH },
  expected_revision: { type: "string", description: "Required for insert, replace, and delete. Omit for create, which has no prior revision." },
  index: { type: "integer", description: "Zero-based cell index. Required for insert, replace, and delete. Ignored for create." },
  action: {
    type: "string",
    required: true,
    enum: ["insert", "replace", "delete", "create"],
    description: "insert and replace require kind and source; delete ignores cell fields; create makes a new empty .ipynb at path and ignores cell fields, index, and expected_revision",
  },
  kind: { type: "string", enum: ["code", "markdown"], description: "Cell kind. Required for insert and replace." },
  language: { type: "string" },
  source: { type: "string", description: "Cell source. Required for insert and replace." },
};

export const EXECUTE_PARAMETERS = {
  path: { type: "string", required: true, description: PATH },
  expected_revision: { type: "string", required: true, description: REVISION },
  index: { type: "integer", required: true, description: "Zero-based cell index" },
};

/**
 * Kilo's text for arguments that break the tool's schema (src/tool/tool.ts `InvalidArgumentsError`).
 * @param {string} tool
 * @param {string} detail
 * @returns {string}
 */
export function invalidArgumentsText(tool, detail) {
  return `The ${tool} tool was called with invalid arguments: ${detail}.\nPlease rewrite the input so it satisfies the expected schema.`;
}

/** Sent when a path holds a NUL or is empty or too long (protocol.ts `Path`). */
export const PATH_TEXT = "Notebook path must be a request-directory-relative path or an absolute path inside the request directory";

/** Sent when the notebook file is not there. */
export const notFoundText = (path) => `the notebook ${path} does not exist. Create it with notebook_edit and action create, or check the path.`;

/** Sent when `create` finds a file already there. */
export const alreadyExistsText = (path) => `${path} already exists. Read it with notebook_read instead of creating it.`;

/** Sent when `create`'s folder is not there. */
export const noParentText = (folder) => `the folder ${folder} does not exist; create makes a notebook only in an existing folder.`;

/** Sent when the cell to run is not a code cell, or not Python. */
export const notCodeText = (index, kind) => `cell ${index} is a ${kind} cell; only code cells run.`;
export const notPythonText = (language) => `this notebook's cells are ${language}; notebook_execute runs only Python cells, in a Python Jupyter kernel.`;

/** Sent when no kernel could be started, with the reason. */
export const noKernelText = (reason) => `no Jupyter kernel could be started for this notebook: ${reason}`;

/** Sent when a kernel did not answer in time (Kilo's code `timeout`; the extension's limits). */
export const startTimeoutText = (seconds) => `the Jupyter kernel did not start within ${seconds} seconds.`;
export const runTimeoutText = (minutes) => `the cell ran longer than ${minutes} minutes and was stopped; the kernel was restarted, so its earlier variables are gone.`;

/** Sent when the kernel ended while it ran a cell. */
export const kernelDiedText = (detail) => `the Jupyter kernel stopped while it ran the cell${detail ? `: ${detail}` : "."} The next run starts a new kernel.`;

/** Sent when the call is cancelled (notebook-host.ts `runner`). */
export const CANCELLED_TEXT = "The notebook tool call was cancelled";
