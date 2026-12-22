import assert from "node:assert/strict";
import { test } from "node:test";
import { problemsOfFamily } from "../../definition/options.mjs";
import { exitPlanModeTool } from "./exit-plan-mode.mjs";
import family, { EXIT_PLUGIN, PLUGIN, todoOptions } from "./family.mjs";
import { readPlansTool } from "./plugin.mjs";

const FULL = { fullContext: "readwrite", compactedContext: "readwrite", dialogue: "read", episodic: "readwrite", plans: "readwrite" };
const definition = (memory, agentOptions) => ({ agents: [{ id: "lead", name: "Lead" }], swarms: [{ id: "main", agents: [{ agentId: "lead", memory }] }], ...(agentOptions ? { agentOptions } : {}) });
const lead = { id: "lead", name: "Lead" };

test("the planning family is a sound declaration", () => {
  assert.deepEqual(problemsOfFamily(family), []);
  assert.deepEqual(family.tools.map((tool) => tool.id), ["todo_write", "read_plans", "exit_plan_mode", "task_done", "task_cancel_request", "task_change_request", "leave_pending"]);
});

test("exit_plan_mode is mounted on its plugin for an agent with plan mode", () => {
  const out = family.compile({ definition: definition(FULL), agent: lead, tools: ["exit_plan_mode"], options: { "plan-mode": { planMode: true } } });
  assert.deepEqual(out.preset, [{ id: "littlewhale-exit-plan-mode", name: EXIT_PLUGIN }]);
  assert.deepEqual(out.surface, { exit_plan_mode: { from: "exit_plan_mode" } });
});

test("exit_plan_mode is withheld with a note from an agent without plan mode, the agent's own value winning", () => {
  const off = family.compile({ definition: definition(FULL, { lead: { "plan-mode": { planMode: false } } }), agent: lead, tools: ["exit_plan_mode"], options: { "plan-mode": { planMode: true } } });
  assert.deepEqual(off.preset, []);
  assert.deepEqual(off.notes, ["The tool exit_plan_mode is not offered to Lead: the harness does not give it plan mode (planMode is off)."]);
  const missing = family.compile({ definition: definition(FULL), agent: lead, tools: ["exit_plan_mode"], options: {} });
  assert.equal(missing.notes.length, 1);
});

test("exit_plan_mode reads DeepSeek Harness's description and its plan parameter from the library", () => {
  const { description, parameters } = exitPlanModeTool();
  assert.match(description, /^Use only in plan mode\. Present your plan for the user's review/);
  assert.equal(parameters.plan.required, true);
});

test("compile mounts DeepSeek Harness's todo tool with the agent's parallel setting, and read_plans on the family's plugin", () => {
  const out = family.compile({ definition: definition(FULL), agent: lead, tools: ["todo_write", "read_plans"], options: { "todo-list": { todoParallelInProgress: false } } });
  assert.deepEqual(out.preset, [
    { id: "tool-todo", name: "@deepseek-ai/dsh-tool-todo", config: { allowParallelInProgress: false } },
    { id: "littlewhale-planning-tools", name: PLUGIN },
  ]);
  assert.deepEqual(out.surface, { todo_write: { from: "todo_write" }, read_plans: { from: "read_plans" } });
  assert.deepEqual(out.notes, []);
});

test("an agent's own parallel setting wins over the harness's", () => {
  const def = definition(FULL, { lead: { "todo-list": { todoParallelInProgress: true } } });
  assert.equal(todoOptions(def, lead, { "todo-list": { todoParallelInProgress: false } }).todoParallelInProgress, true);
  const out = family.compile({ definition: def, agent: lead, tools: ["todo_write"], options: { "todo-list": { todoParallelInProgress: false } } });
  assert.equal(out.preset[0].config.allowParallelInProgress, true);
});

test("a swarm that gives no access to plans withholds both tools with notes", () => {
  const out = family.compile({ definition: definition({ ...FULL, plans: "none" }), agent: lead, tools: ["todo_write", "read_plans"], options: {} });
  assert.deepEqual(out.preset, []);
  assert.deepEqual(out.notes, [
    "The tool todo_write is not offered to Lead: its swarm does not give it Write access to Plans.",
    "The tool read_plans is not offered to Lead: its swarm does not give it Read access to Plans.",
  ]);
});

test("read_plans takes its description from its prompt and its parameters from its library file", () => {
  const { description, parameters } = readPlansTool();
  assert.match(description, /^Read the plans and goals/);
  assert.deepEqual(Object.keys(parameters), ["agent"]);
  assert.equal(parameters.agent.required, undefined);
});

test("the task tools come with a planner: listed without one they are withheld with a note, and with one the feature gives them", () => {
  const without = family.compile({ definition: definition(FULL), agent: lead, tools: ["task_done"], options: {} });
  assert.deepEqual([without.surface, without.notes], [{}, ["The tool task_done is not offered to Lead: the harness does not give it a planner (smartPlanner is off)."]]);
  const own = family.compile({ definition: definition(FULL, { lead: { "smart-planner": { smartPlanner: true } } }), agent: lead, tools: ["task_done"], options: {} });
  assert.deepEqual([own.surface, own.notes], [{}, []]);
});
