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

liveTest("a live small model in plan mode presents its plan with exit_plan_mode", async (t, live) => {
  covers(t, "tool.exit_plan_mode:live");
  const h = await liveHarness(t, {
    features: ["plan-mode"],
    agents: [{ tools: ["exit_plan_mode", "read"], prompt: "You are a careful software planner." }],
    options: { "plan-mode": { planMode: true } },
    client: { questions: true },
    answer: () => ({ cancelled: true }),
  }, live);
  await h.send("Hello.");
  await h.node.command("plan-mode", { session: h.node.session, active: true });
  // The request leaves nothing to ask: plan mode's guidance has the model question the user about every open
  // decision first, and a model that asks instead of presenting does what it was told.
  const answer = await h.send("The folder is empty, and the site will be plain HTML and CSS with no build step. I have no other preferences, so ask me nothing. Plan how to add a contact page to it, then present the plan for my review with exit_plan_mode.");
  assert.equal(answer.error, false, answer.text);
  const calls = h.sessionEvents().filter((event) => event.type === "tool/call").map((event) => event.data.name);
  assert.ok(calls.includes("exit_plan_mode"), `the model called ${calls.join(", ") || "no tool"}`);
});
