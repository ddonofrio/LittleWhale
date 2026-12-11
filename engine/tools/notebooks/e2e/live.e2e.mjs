// The notebooks family on a live small model: asked in plain words, the model reads a notebook, and adds a cell to
// one, unaided. Runs with LITTLEWHALE_E2E=live or all, and is skipped without an OpenRouter key.
import assert from "node:assert/strict";
import { covers, liveHarness, liveTest } from "../../../testing/index.mjs";
import { serializeNotebook } from "../notebook.mjs";

const NOTEBOOK = serializeNotebook({
  cells: [
    { cell_type: "markdown", metadata: {}, source: "# Pod census" },
    { cell_type: "code", execution_count: 1, metadata: {}, source: "pods = {'orca': 7, 'beluga': 12}", outputs: [] },
  ],
  metadata: { kernelspec: { name: "python3", language: "python" }, language_info: { name: "python" } },
  nbformat: 4,
  nbformat_minor: 5,
});

const PROMPT = "You are a helpful assistant who works on Jupyter notebooks in the current folder with your notebook tools.";

/** The names of the tools the lead called, in order. */
const called = (h) => h.sessionEvents().filter((event) => event.type === "tool/call").map((event) => event.data.name);

liveTest("a live small model asked what a notebook holds reads it with notebook_read", async (t, live) => {
  covers(t, "tool.notebook_read:live");
  const h = await liveHarness(t, { agents: [{ tools: ["notebook_read"], prompt: PROMPT }], files: { "census.ipynb": NOTEBOOK } }, live);
  const answer = await h.send("How many belugas does the notebook census.ipynb count? Look inside it.");
  assert.equal(answer.error, false, answer.text);
  assert.ok(called(h).includes("notebook_read"), `the model called ${called(h).join(", ") || "no tool"}`);
});

liveTest("a live small model asked to add a cell to a notebook does it with notebook_edit", async (t, live) => {
  covers(t, "tool.notebook_edit:live");
  const h = await liveHarness(t, { agents: [{ tools: ["notebook_read", "notebook_edit"], prompt: PROMPT }], files: { "census.ipynb": NOTEBOOK } }, live);
  const answer = await h.send("Add a markdown cell at the end of census.ipynb that says: Counted in 2026.");
  assert.equal(answer.error, false, answer.text);
  assert.ok(called(h).includes("notebook_edit"), `the model called ${called(h).join(", ") || "no tool"}`);
  const cells = JSON.parse((await h.files())["census.ipynb"]).cells;
  assert.ok(cells.some((cell) => cell.cell_type === "markdown" && [cell.source].flat().join("").includes("Counted in 2026")), JSON.stringify(cells));
});
