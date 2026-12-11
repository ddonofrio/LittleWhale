// The office family through the public API, on the scripted model, with LibreOffice compiled to WebAssembly in the
// runtime: the lead renders, converts, and recalculates small documents the tests write (documents.mjs).
import assert from "node:assert/strict";
import { readFile, realpath } from "node:fs/promises";
import { join } from "node:path";
import { call, covers, harness, say, test, toolNames, toolResults } from "../../../testing/index.mjs";
import { docx, xlsx } from "./documents.mjs";

const OFFICE_TOOLS = ["office_render", "office_convert", "office_recalculate"];
const FILES = { "whales.docx": docx(), "sums.xlsx": xlsx() };

/** Run the lead through `calls`; resolve with the harness, each tool result, and the environment's real path. */
async function withDocuments(t, calls, agent = {}) {
  const h = await harness(t, { agents: [{ tools: OFFICE_TOOLS, ...agent }], files: FILES, script: [...calls, say("Done.")] });
  await h.send("Work on the documents.");
  return { h, results: toolResults(h.requests().at(-1)), folder: await realpath(h.folder) };
}

/** The images a request attaches after the tool results, as the Chat Completions adapter sends them. */
function attachedImages(request) {
  return request.body.messages.filter((item) => item.role === "user" && Array.isArray(item.content)).flatMap((item) => item.content).filter((part) => part.type === "image_url");
}

/** The temporary file a conversion's result names. */
function outputOf(text) {
  return /: (\/\S+)\nCopy this temporary file/.exec(text)?.[1];
}

test("office_render renders a document's pages as images the model sees, without loading a skill first", async (t) => {
  covers(t, "tool.office_render:valid");
  const { h, folder } = await withDocuments(t, [call("office_render", { input: "whales.docx", dpi: 24 })], { input: ["text", "image"] });
  assert.deepEqual(toolNames(h.requests()[0]).sort(), OFFICE_TOOLS.toSorted());
  const [result] = toolResults(h.requests().at(-1));
  assert.ok(result.text.startsWith(`Rendered 2 images of ${join(folder, "whales.docx")} (2 in the document) at 24 DPI.\nPage 1: 204x264 px`), result.text);
  assert.equal(attachedImages(h.requests().at(-1)).length, 2);
});

test("office_render renders only the pages asked for", async (t) => {
  covers(t, "tool.office_render:pages");
  const { h } = await withDocuments(t, [call("office_render", { input: "whales.docx", pages: [2], dpi: 24 })], { input: ["text", "image"] });
  assert.match(toolResults(h.requests().at(-1))[0].text, /^Rendered 1 image of .* \(2 in the document\) at 24 DPI\.\nPage 2: /);
  assert.equal(attachedImages(h.requests().at(-1)).length, 1);
});

test("office_render with a resolution out of range comes back as an error naming it", async (t) => {
  covers(t, "tool.office_render:invalid-arguments");
  const { results } = await withDocuments(t, [call("office_render", { input: "whales.docx", dpi: 5 })], { input: ["text", "image"] });
  assert.match(results[0].text, /^Error: invalid arguments: .*dpi/);
});

test("office_render for a model that reads no images is refused", async (t) => {
  covers(t, "tool.office_render:failure");
  const { results, folder } = await withDocuments(t, [call("office_render", { input: "whales.docx", dpi: 24 })]);
  assert.equal(results[0].text, `Error: cannot render "${join(folder, "whales.docx")}": model "lead" does not accept images`);
});

test("office_render of a file outside the environment is refused", async (t) => {
  covers(t, "tool.office_render:boundary");
  const { results } = await withDocuments(t, [call("office_render", { input: "/etc/hosts.docx" })], { input: ["text", "image"] });
  assert.match(results[0].text, /^Error: cannot read "\/etc\/hosts\.docx": /);
});

test("office_convert converts a document to a temporary file the shell can copy", async (t) => {
  covers(t, "tool.office_convert:valid");
  const { results, folder } = await withDocuments(t, [call("office_convert", { input: "whales.docx", format: "txt" })]);
  assert.ok(results[0].text.startsWith(`Converted ${join(folder, "whales.docx")} to txt (`), results[0].text);
  const text = await readFile(outputOf(results[0].text), "utf8");
  assert.match(text, /Blue whales eat krill\./);
  assert.match(text, /Narwhals have tusks\./);
});

test("office_convert to a format of another kind of document comes back as an error listing the formats", async (t) => {
  covers(t, "tool.office_convert:invalid-arguments");
  const { results } = await withDocuments(t, [call("office_convert", { input: "whales.docx", format: "xlsx" })]);
  assert.equal(results[0].text, 'Error: invalid arguments: cannot convert "whales.docx" to xlsx: this file converts to pdf, docx, odt, txt');
});

test("office_convert of a document that does not exist says so", async (t) => {
  covers(t, "tool.office_convert:failure");
  const { results, folder } = await withDocuments(t, [call("office_convert", { input: "missing.docx", format: "pdf" })]);
  assert.equal(results[0].text, `Error: cannot read "${join(folder, "missing.docx")}": not found`);
});

test("office_convert of a file outside the environment is refused", async (t) => {
  covers(t, "tool.office_convert:boundary");
  const { results } = await withDocuments(t, [call("office_convert", { input: "/etc/hosts.docx", format: "pdf" })]);
  assert.match(results[0].text, /^Error: cannot read "\/etc\/hosts\.docx": /);
});

test("office_recalculate computes a workbook's formulas", async (t) => {
  covers(t, "tool.office_recalculate:valid");
  const { results } = await withDocuments(t, [
    call("office_recalculate", { input: "sums.xlsx", format: "ods" }),
    (request) => call("office_convert", { input: outputOf(toolResults(request).at(-1).text), format: "csv" }),
  ]);
  assert.match(results[0].text, /^Recalculated .*sums\.xlsx to ods \(/);
  assert.equal((await readFile(outputOf(results[1].text), "utf8")).trim(), "40,2,42");
});

test("office_recalculate of a document that is not a workbook comes back as an error", async (t) => {
  covers(t, "tool.office_recalculate:invalid-arguments");
  const { results } = await withDocuments(t, [call("office_recalculate", { input: "whales.docx", format: "xlsx" })]);
  assert.match(results[0].text, /^Error: invalid arguments: /);
});
