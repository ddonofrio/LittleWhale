import assert from "node:assert/strict";
import { test } from "node:test";
import { problemsOfFeature } from "../../definition/options.mjs";
import feature, { noPlannerNote, PLUGIN } from "./feature.mjs";

const compile = ({ on = true, planner = true } = {}) =>
  feature.compile({ definition: { agents: [{ id: "lead", name: "Lead" }], options: { "smart-planner": { smartPlanner: planner } } }, options: {}, optionsFor: () => ({ taskChronometer: on, chronometerMinutes: 5 }) });

test("the task-chronometer feature is a sound declaration, off in every preset", () => {
  assert.deepEqual(problemsOfFeature(feature), []);
  assert.deepEqual(Object.values(feature.options[0].presets), [false, false, false, false]);
});

test("it is mounted when some agent has it, with a note for one that has no planner", () => {
  assert.deepEqual(compile({ on: false }), {});
  assert.deepEqual([compile().root[0].name, compile().notes], [PLUGIN, []]);
  assert.deepEqual(compile({ planner: false }).notes, [noPlannerNote("Lead")]);
});
