import assert from "node:assert/strict";
import { test } from "node:test";
import { problemsOfFamily } from "../../definition/options.mjs";
import family, { GOAL_TOOLS } from "./family.mjs";

const lead = { id: "lead", name: "Lead" };

test("the goals family is a sound declaration of the three goal tools", () => {
  assert.deepEqual(problemsOfFamily(family), []);
  assert.deepEqual(family.tools.map((tool) => tool.id), GOAL_TOOLS);
});

test("an agent with goals gets DeepSeek Harness's tool-goal with its three-round threshold", () => {
  const out = family.compile({ definition: { agents: [lead] }, agent: lead, tools: ["create_goal", "update_goal"], options: { "goal-mode": { goals: true } } });
  assert.deepEqual(out.preset, [{ id: "tool-goal", name: "@deepseek-ai/dsh-tool-goal", config: { blockedAfterConsecutiveRounds: 3 } }]);
  assert.deepEqual(out.surface, { create_goal: { from: "create_goal" }, update_goal: { from: "update_goal" } });
});

test("an agent without goals, by its own value or the harness's, gets a note for each tool", () => {
  const own = family.compile({ definition: { agentOptions: { lead: { "goal-mode": { goals: false } } } }, agent: lead, tools: ["get_goal"], options: { "goal-mode": { goals: true } } });
  assert.deepEqual(own, { notes: ["The tool get_goal is not offered to Lead: the harness does not let it hold goals (goals is off)."] });
  assert.equal(family.compile({ definition: {}, agent: lead, tools: ["get_goal"], options: {} }).notes.length, 1);
});
