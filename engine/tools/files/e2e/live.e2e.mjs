// The files family on a live small model: asked in plain words, the model creates a file through `write` unaided.
// Runs with LITTLEWHALE_E2E=live or all, and is skipped without an OpenRouter key.
import assert from "node:assert/strict";
import { covers, liveHarness, liveTest } from "../../../testing/index.mjs";

liveTest("a live small model asked to create a file writes it with the given content", async (t, live) => {
  covers(t, "tool.write:live");
  const h = await liveHarness(t, { agents: [{ tools: ["write"], prompt: "You are a helpful assistant who works on files in the current folder." }] }, live);
  const answer = await h.send("Create a file named greeting.txt in the current folder containing exactly this text: Hello, whale!");
  assert.equal(answer.error, false, answer.text);
  const calls = h.sessionEvents().filter((event) => event.type === "tool/call").map((event) => event.data.name);
  assert.ok(calls.includes("write"), `the model called ${calls.join(", ") || "no tool"}`);
  const files = await h.files();
  assert.equal(files["greeting.txt"]?.trim(), "Hello, whale!");
});
