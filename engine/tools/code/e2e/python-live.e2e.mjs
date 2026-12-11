// The code family's `python` on a live small model: asked in plain words for an exact computation, the model runs
// Python unaided. Runs with LITTLEWHALE_E2E=live or all, and is skipped without an OpenRouter key.
import assert from "node:assert/strict";
import { covers, liveHarness, liveTest } from "../../../testing/index.mjs";

liveTest("a live small model asked to compute something with Python runs the python tool", async (t, live) => {
  covers(t, "tool.python:live");
  const h = await liveHarness(t, { agents: [{ tools: ["python"], prompt: "You are a helpful assistant. Use your tools to compute exact answers." }] }, live);
  const answer = await h.send("Use Python to compute the sum of the squares of the integers from 1 to 1234, and tell me the number.");
  assert.equal(answer.error, false, answer.text);
  const calls = h.sessionEvents().filter((event) => event.type === "tool/call").map((event) => event.data.name);
  assert.ok(calls.includes("python"), `the model called ${calls.join(", ") || "no tool"}`);
  const results = h.sessionEvents().filter((event) => event.type === "tool/result").map((event) => JSON.stringify(event.data));
  assert.ok(results.some((text) => text.includes("627121885")), "no python result held the sum");
});
