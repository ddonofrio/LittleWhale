// The worktrees family on a live small model: asked in plain words, the model enters a new git worktree and leaves
// it unaided. Runs with LITTLEWHALE_E2E=live or all, and is skipped without an OpenRouter key.
import assert from "node:assert/strict";
import { covers, liveHarness, liveTest } from "../../../testing/index.mjs";
import { branches, commitAll } from "./repo.mjs";

liveTest("a live small model creates a worktree, works in it, and leaves it", async (t, live) => {
  covers(t, "tool.enter_worktree:live", "tool.exit_worktree:live");
  const h = await liveHarness(t, { agents: [{ tools: ["enter_worktree", "exit_worktree"], prompt: "You are a helpful assistant working in a git repository." }], files: { "README.md": "# Project\n" } }, live);
  commitAll(h.folder);
  const answer = await h.send("Create a new git worktree named experiment and enter it. Then leave it again, returning to the main checkout.");
  assert.equal(answer.error, false, answer.text);
  const calls = h.sessionEvents().filter((event) => event.type === "tool/call").map((event) => event.data.name);
  assert.ok(calls.includes("enter_worktree"), `the model called ${calls.join(", ") || "no tool"}`);
  assert.ok(calls.includes("exit_worktree"), `the model called ${calls.join(", ") || "no tool"}`);
  assert.ok(branches(h.folder).includes("experiment"), `branches: ${branches(h.folder).join(", ")}`);
});
