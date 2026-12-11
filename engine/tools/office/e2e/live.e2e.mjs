// The office family on a live small model: asked in plain words, the model converts a document, recalculates a
// workbook, and renders a page it then reads. Runs with LITTLEWHALE_E2E=live or all, and is skipped without an
// OpenRouter key.
import assert from "node:assert/strict";
import { covers, liveHarness, liveTest } from "../../../testing/index.mjs";
import { docx, xlsx } from "./documents.mjs";

const AGENT = { tools: ["office_render", "office_convert", "office_recalculate"], prompt: "You are a helpful assistant who works with office documents." };
const FILES = { "whales.docx": docx(), "sums.xlsx": xlsx() };

/** The tool calls the lead logged, by name. */
function calledTools(h) {
  return h.sessionEvents().filter((event) => event.type === "tool/call").map((event) => event.data.name);
}

liveTest("a live small model converts a document to text and recalculates a workbook", async (t, live) => {
  covers(t, "tool.office_convert:live", "tool.office_recalculate:live");
  const h = await liveHarness(t, { agents: [AGENT], files: FILES }, live);
  const answer = await h.send("Convert whales.docx to txt, then recalculate sums.xlsx to xlsx. Tell me the paths of both new files.");
  assert.equal(answer.error, false, answer.text);
  const calls = calledTools(h);
  assert.ok(calls.includes("office_convert") && calls.includes("office_recalculate"), `the model called ${calls.join(", ") || "no tool"}`);
});

liveTest("a live small model renders a page of a document and reads it", async (t, live) => {
  covers(t, "tool.office_render:live");
  const h = await liveHarness(t, { agents: [{ ...AGENT, input: ["text", "image"] }], files: FILES }, live);
  const answer = await h.send("Render the first page of whales.docx at 96 DPI and tell me what animal it mentions.");
  assert.equal(answer.error, false, answer.text);
  assert.ok(calledTools(h).includes("office_render"), `the model called ${calledTools(h).join(", ") || "no tool"}`);
  assert.match(answer.text, /whale/i);
});
