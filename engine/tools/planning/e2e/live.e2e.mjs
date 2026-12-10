// The planning family on a live small model: asked in plain words, the model writes a plan with todo_write and
// reads it back with read_plans. Runs with LITTLEWHALE_E2E=live or all, and is skipped without an OpenRouter key.
import assert from "node:assert/strict";
import { covers, liveHarness, liveTest } from "../../../testing/index.mjs";

/** The features this file's harnesses mount: an end-to-end test runs exactly the features it names. */
const FEATURES = ["agent-definition", "todo-list"];

liveTest("a live small model writes a three-step plan and reads the plans back", async (t, live) => {
  covers(t, "tool.todo_write:live", "tool.read_plans:live");
  const h = await liveHarness(t, { features: FEATURES, agents: [{ tools: ["todo_write", "read_plans"], prompt: "You plan your work with todo_write and can read plans with read_plans." }] }, live);
  const answer = await h.send("Use todo_write to make a plan of three steps for baking bread, the first in progress. Then call read_plans and tell me the first step.");
  assert.equal(answer.error, false, answer.text);
  const calls = h.sessionEvents().filter((event) => event.type === "tool/call").map((event) => event.data.name);
  assert.ok(calls.includes("todo_write") && calls.includes("read_plans"), `the model called ${calls.join(", ") || "no tool"}`);
  const writes = h.sessionEvents().filter((event) => event.type === "todo/write");
  assert.ok(writes.length > 0 && writes.at(-1).data.todos.length >= 2);
});
