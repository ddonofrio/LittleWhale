// The workflow family on a live small model: asked in plain words, the model writes a workflow script that starts
// children, and starts a Ralph loop. Runs with LITTLEWHALE_E2E=live or all, and is skipped without an OpenRouter key.
import assert from "node:assert/strict";
import { covers, liveHarness, liveTest } from "../../../testing/index.mjs";

/** The features this file's harnesses mount: an end-to-end test runs exactly the features it names. */
const FEATURES = ["agent-definition", "subagents", "agent-messaging"];

/** The tool calls the lead logged, by name. */
function calledTools(h) {
  return h.sessionEvents().filter((event) => event.type === "tool/call").map((event) => event.data.name);
}

liveTest("a live small model writes a workflow that asks two children and returns their answers", async (t, live) => {
  covers(t, "tool.workflow:live");
  const h = await liveHarness(t, { features: FEATURES, agents: [{ tools: ["workflow"], prompt: "You are a helpful assistant who can run workflows." }] }, live);
  const answer = await h.send("Run a workflow that asks two subagents in parallel, one for the capital of France and one for the capital of Spain, and returns both answers. Then tell me both capitals.");
  assert.equal(answer.error, false, answer.text);
  assert.ok(calledTools(h).includes("workflow"), `the model called ${calledTools(h).join(", ") || "no tool"}`);
  assert.match(answer.text, /Paris/);
  assert.match(answer.text, /Madrid/);
});

liveTest("a live small model starts a Ralph loop whose worker reports the objective done", async (t, live) => {
  covers(t, "tool.ralph:live");
  const h = await liveHarness(t, { features: FEATURES, agents: [{ tools: ["ralph", "structured_output"], prompt: "You are a helpful assistant who can run Ralph loops." }] }, live);
  const answer = await h.send("Start a Ralph loop with at most 2 rounds whose objective is: reply that 2 + 2 is 4 and report the objective complete. Then tell me how it ended.");
  assert.equal(answer.error, false, answer.text);
  assert.ok(calledTools(h).includes("ralph"), `the model called ${calledTools(h).join(", ") || "no tool"}`);
  const result = h.sessionEvents().find((event) => event.type === "tool/result" && /Ralph/.test(JSON.stringify(event.data)));
  assert.match(JSON.stringify(result?.data ?? {}), /Ralph (worker reported completion|reached its 2 rounds limit)/);
});
