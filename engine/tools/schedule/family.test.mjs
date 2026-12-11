import assert from "node:assert/strict";
import { test } from "node:test";
import { problemsOfFamily } from "../../definition/options.mjs";
import family, { PLUGIN } from "./family.mjs";
import { modelTask, parameterSchema, resultText, scheduleTool } from "./plugin.mjs";

const lead = { id: "lead", name: "Lead" };

test("the schedule family is a sound declaration of DeepSeek Harness's four tools", () => {
  assert.deepEqual(problemsOfFamily(family), []);
  assert.deepEqual(family.tools.map((tool) => tool.id), ["schedule_create", "schedule_list", "schedule_view", "schedule_edit"]);
});

test("an agent that may schedule gets the family's plugin with its limits", () => {
  const out = family.compile({ definition: {}, agent: lead, tools: ["schedule_create"], options: { scheduling: { agentWakeups: true, maxWakeupsPerSession: null, missedOccurrences: "all" } } });
  assert.deepEqual(out.preset, [{ id: "littlewhale-schedule-tools", name: PLUGIN, config: { tools: ["schedule_create"], limits: { minSeconds: 10, horizonDays: 7, maxPerSession: null, missed: "all", timeoutSeconds: 1200, notice: true } } }]);
});

test("an agent that may not schedule gets a note for each tool", () => {
  assert.deepEqual(family.compile({ definition: {}, agent: lead, tools: ["schedule_list"], options: {} }), {
    notes: ["The tool schedule_list is not offered to Lead: the harness does not let it schedule tasks (agentWakeups is off)."],
  });
});

test("the tools read DeepSeek Harness's descriptions, and quoted choices become an enum", () => {
  const { description, parameters } = scheduleTool("schedule_create");
  assert.match(description, /^Create a scheduled task\./);
  assert.deepEqual(parameters.target.enum, ["this_session", "new_once", "new"]);
  assert.deepEqual(parameterSchema({ name: "id", type: "string", required: true, description: "Task id." }), { type: "string", required: true, description: "Task id." });
});

test("a task reads as DeepSeek Harness's fields, with a clamp notice after it", () => {
  const schedule = { id: "s1", title: "T", prompt: "P", rrule: "R", scheduledAt: "x", target: "this_session", session: "ses", status: "active", updatedAt: "u", history: [] };
  assert.deepEqual(modelTask(schedule).target, { kind: "session", sessionId: "ses" });
  assert.equal(resultText({ schedule, notice: "Raised." }).split("\n\n")[1], "Raised.");
  assert.equal(resultText({ error: { code: "too_many", message: "m" } }), '{"code":"too_many","message":"m"}');
  assert.equal(resultText({ id: "s1", code: "schedule_not_found" }), '{"id":"s1","code":"schedule_not_found"}');
});
