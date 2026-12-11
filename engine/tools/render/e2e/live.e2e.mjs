// The render family on a live small model: asked in plain words, the model hands a finished file to the user with
// `present` unaided. Runs with LITTLEWHALE_E2E=live or all, and is skipped without an OpenRouter key.
import assert from "node:assert/strict";
import { covers, liveHarness, liveTest } from "../../../testing/index.mjs";

liveTest("a live small model asked to hand over a file presents it", async (t, live) => {
  covers(t, "tool.present:live");
  const h = await liveHarness(t, { agents: [{ tools: ["present"], prompt: "You are a helpful assistant. Files in the current folder can be handed to the user as deliverables." }], files: { "summary.md": "# Summary\n\nAll done." } }, live);
  const answer = await h.send("The file summary.md is finished. Present it to me as a deliverable.");
  assert.equal(answer.error, false, answer.text);
  const calls = h.sessionEvents().filter((event) => event.type === "tool/call").map((event) => event.data.name);
  assert.ok(calls.includes("present"), `the model called ${calls.join(", ") || "no tool"}`);
  assert.ok(h.eventsOf("show").some((event) => event.files.some((file) => file.path.endsWith("summary.md"))));
});

liveTest("a live small model asked for a chart calls chart unaided", async (t, live) => {
  covers(t, "tool.chart:live");
  const h = await liveHarness(t, { agents: [{ tools: ["chart"], prompt: "You are a helpful assistant." }], client: { shows: ["chart"] } }, live);
  const answer = await h.send("Show me a bar chart of these sales: January 3, February 5, March 4.");
  assert.equal(answer.error, false, answer.text);
  const calls = h.sessionEvents().filter((event) => event.type === "tool/call").map((event) => event.data.name);
  assert.ok(calls.includes("chart"), `the model called ${calls.join(", ") || "no tool"}`);
  assert.ok(h.eventsOf("show").some((event) => event.what === "chart" && event.spec?.data));
});

liveTest("a live small model asked for an interactive page calls render_html unaided", async (t, live) => {
  covers(t, "tool.render_html:live");
  const h = await liveHarness(t, { agents: [{ tools: ["render_html"], prompt: "You are a helpful assistant." }], client: { shows: ["html"] } }, live);
  const answer = await h.send("Make me a small web page with a button that counts how many times it was clicked, and show it to me.");
  assert.equal(answer.error, false, answer.text);
  const calls = h.sessionEvents().filter((event) => event.type === "tool/call").map((event) => event.data.name);
  assert.ok(calls.includes("render_html"), `the model called ${calls.join(", ") || "no tool"}`);
  assert.ok(h.eventsOf("show").some((event) => event.what === "html" && /button/i.test(event.html)));
});
