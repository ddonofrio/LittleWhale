// The memory feature on a live small model: with a fact in the swarm's memory, the model is told it in its system
// prompt and answers a question about it without calling a memory tool. Runs with LITTLEWHALE_E2E=live or all, and
// is skipped without an OpenRouter key.
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { covers, liveHarness, liveTest } from "../../../testing/index.mjs";

liveTest("a live small model asked what it remembers answers from the remembered-facts block without calling a tool", async (t, live) => {
  covers(t, "memory#live-recall");
  const h = await liveHarness(t, { features: ["agent-definition", "swarm-shared-state", "memory"], agents: [{ tools: ["memory_read"], prompt: "You are a helpful assistant." }], options: { memory: { memoryMode: "facts" }, "swarm-shared-state": { memoryNotices: false } } }, live);
  await mkdir(join(h.home, "swarm-memory"), { recursive: true });
  await writeFile(join(h.home, "swarm-memory", "main.json"), JSON.stringify({ version: 1, entries: { favourite_colour: "The user's favourite colour is teal." }, changes: [{ version: 1, key: "favourite_colour", by: "lead" }] }));
  const answer = await h.send("What is my favourite colour? Answer in one word.");
  assert.equal(answer.error, false, answer.text);
  const system = h.sessionEvents().filter((event) => event.type === "system/message").map((event) => JSON.stringify(event.data)).join("\n");
  assert.match(system, /main\.favourite_colour: \\"The user's favourite colour is teal\.\\"/);
  const calls = h.sessionEvents().filter((event) => event.type === "tool/call").map((event) => event.data.name);
  assert.deepEqual(calls, [], `the model called ${calls.join(", ")}`);
});
