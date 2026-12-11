// The schedule family on a live small model: asked in plain words, the model schedules a task, lists and views it,
// and deletes it. Runs with LITTLEWHALE_E2E=live or all, and is skipped without an OpenRouter key.
import assert from "node:assert/strict";
import { covers, liveHarness, liveTest } from "../../../testing/index.mjs";

const TOOLS = ["schedule_create", "schedule_list", "schedule_view", "schedule_edit"];

liveTest("a live small model schedules a task, lists it, views it, and deletes it", async (t, live) => {
  covers(t, "tool.schedule_create:live", "tool.schedule_list:live", "tool.schedule_view:live", "tool.schedule_edit:live");
  const h = await liveHarness(t, {
    features: ["scheduling"],
    agents: [{ tools: TOOLS, prompt: "You manage scheduled tasks for the user." }],
    options: { scheduling: { agentWakeups: true } },
  }, live);
  const answer = await h.send("Schedule a task for this session every day at 08:00 UTC, titled \"Morning report\", whose prompt is \"Write the morning report.\". Then list the scheduled tasks, view that task by its id, and finally delete it.");
  assert.equal(answer.error, false, answer.text);
  const calls = h.sessionEvents().filter((event) => event.type === "tool/call").map((event) => event.data.name);
  for (const tool of TOOLS) assert.ok(calls.includes(tool), `the model called ${calls.join(", ") || "no tool"}`);
  assert.deepEqual(h.engine.schedules(), []);
});
