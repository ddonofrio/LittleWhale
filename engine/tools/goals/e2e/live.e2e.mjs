// The goals family on a live small model: asked in plain words, the model creates a goal, reads it, and marks it
// complete. Runs with LITTLEWHALE_E2E=live or all, and is skipped without an OpenRouter key.
import assert from "node:assert/strict";
import { covers, liveHarness, liveTest } from "../../../testing/index.mjs";

liveTest("a live small model creates a goal, reads it, and marks it complete", async (t, live) => {
  covers(t, "tool.create_goal:live", "tool.get_goal:live", "tool.update_goal:live");
  const h = await liveHarness(t, {
    features: ["goal-mode"],
    agents: [{ tools: ["create_goal", "get_goal", "update_goal"], prompt: "You track long tasks as goals." }],
    options: { "goal-mode": { goals: true, goalMaxRounds: 1, goalRoundDelaySeconds: 0 } },
  }, live);
  const answer = await h.send("Create a goal with the objective \"say hello\". Then read the goal with get_goal, and mark it complete with update_goal using its id and revision.");
  assert.equal(answer.error, false, answer.text);
  const calls = h.sessionEvents().filter((event) => event.type === "tool/call").map((event) => event.data.name);
  for (const tool of ["create_goal", "get_goal", "update_goal"]) assert.ok(calls.includes(tool), `the model called ${calls.join(", ") || "no tool"}`);
  await h.node.command("goal", { session: h.node.session, action: "pause" }).catch(() => {});
});
