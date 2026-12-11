// The team family on a live small model: asked in plain words, the model plans work on the shared task board and
// moves a task through it unaided. Runs with LITTLEWHALE_E2E=live or all, and is skipped without an OpenRouter key.
import assert from "node:assert/strict";
import { covers, liveHarness, liveTest } from "../../../testing/index.mjs";

liveTest("a live small model creates tasks on the board, reads them, and completes one", async (t, live) => {
  covers(t, "tool.team_task_create:live", "tool.team_task_list:live", "tool.team_task_get:live", "tool.team_task_update:live");
  const h = await liveHarness(t, { agents: [{ tools: ["team_task_create", "team_task_get", "team_task_list", "team_task_update"], prompt: "You are the lead of a small team and keep its work on the shared task board." }] }, live);
  const answer = await h.send(
    "On the team task board, create two tasks: \"Draft the outline\" and \"Review the outline\". Then list the tasks, get the details of the draft task, claim it, and mark it complete.",
  );
  assert.equal(answer.error, false, answer.text);
  const calls = h.sessionEvents().filter((event) => event.type === "tool/call").map((event) => event.data.name);
  for (const tool of ["team_task_create", "team_task_list", "team_task_get", "team_task_update"]) assert.ok(calls.includes(tool), `the model called ${calls.join(", ") || "no tool"}`);
});
