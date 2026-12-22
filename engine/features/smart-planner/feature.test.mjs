import assert from "node:assert/strict";
import { test } from "node:test";
import { problemsOfFeature } from "../../definition/options.mjs";
import feature, { PLUGIN, TASK_TOOLS, TOOLS_PLUGIN } from "./feature.mjs";
import { taskTool } from "./tools-plugin.mjs";

const AGENTS = [{ id: "lead", tools: [] }, { id: "coder", tools: ["task_done"] }];
const options = Object.fromEntries(feature.options.map((option) => [option.id, option.presets.littlewhale]));
const compiled = (on) => feature.compile({ definition: { agents: AGENTS }, options, optionsFor: (agent) => ({ ...options, smartPlanner: on.includes(agent.id) }) });

test("the smart-planner feature is a sound declaration, off in every preset", () => {
  assert.deepEqual(problemsOfFeature(feature), []);
  assert.deepEqual(Object.values(feature.options[0].presets), [false, false, false, false]);
});

test("nothing is mounted without a planned agent; with one, the root plugin and that agent's tools", () => {
  assert.deepEqual(compiled([]), {});
  const out = compiled(["coder"]);
  assert.deepEqual(out.root.map((row) => row.name), [PLUGIN]);
  assert.ok(Object.values(out.root[0].config.options).every((value) => value !== undefined), "each option reaches the plugin");
  assert.equal(Object.keys(out.root[0].config.options).length, feature.options.length - 1);
  assert.deepEqual(out.preset(AGENTS[0]), []);
  assert.deepEqual(out.preset(AGENTS[1]).map((row) => row.name), [TOOLS_PLUGIN]);
  assert.deepEqual(Object.keys(out.tools(AGENTS[1])), TASK_TOOLS);
});

test("an agent's task tools change nothing, and one it lists is declared by its family", () => {
  const declared = (agent) => Object.keys(feature.declareTools({ agent, optionsFor: () => ({ smartPlanner: true }) }));
  assert.deepEqual(declared(AGENTS[0]), TASK_TOOLS);
  assert.deepEqual(declared(AGENTS[1]), TASK_TOOLS.slice(1));
});

test("each task tool reads its texts from the libraries", () => {
  for (const id of TASK_TOOLS) {
    const { description, parameters } = taskTool(id);
    assert.ok(description.length > 50 && !description.includes("## Parameters"));
    assert.ok(Object.values(parameters).every((parameter) => parameter.required), `${id}: a small model leaves out what is optional`);
  }
});
