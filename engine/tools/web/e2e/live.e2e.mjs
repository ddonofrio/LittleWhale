// The web family on a live small model: asked in plain words, the model reads a page through `web_fetch` unaided.
// Runs with LITTLEWHALE_E2E=live or all, and is skipped without an OpenRouter key.
import assert from "node:assert/strict";
import { covers, liveHarness, liveTest } from "../../../testing/index.mjs";
import { startSite } from "./site.mjs";

liveTest("a live small model asked about a page fetches it", async (t, live) => {
  covers(t, "tool.web_fetch:live");
  const site = await startSite(t);
  const h = await liveHarness(t, { agents: [{ tools: ["web_fetch"], prompt: "You are a helpful assistant who can read web pages." }] }, live);
  const answer = await h.send(`Read the page at ${site}/whales and tell me what blue whales eat, according to it.`);
  assert.equal(answer.error, false, answer.text);
  const calls = h.sessionEvents().filter((event) => event.type === "tool/call").map((event) => event.data.name);
  assert.ok(calls.includes("web_fetch"), `the model called ${calls.join(", ") || "no tool"}`);
  assert.match(answer.text, /krill/i);
});
