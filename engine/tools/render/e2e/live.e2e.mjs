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
