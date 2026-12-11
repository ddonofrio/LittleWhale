import assert from "node:assert/strict";
import { test } from "node:test";
import { problemsOfFeature } from "../../definition/options.mjs";
import planMode, { NOT_IMPLEMENTED } from "./feature.mjs";

const option = (id) => planMode.options.find((item) => item.id === id);
const compileWith = (optionsFor) => planMode.compile({ definition: { agents: [{ id: "plan" }, { id: "code" }] }, options: {}, optionsFor, paths: { environment: "/work" } });

test("the plan-mode feature is a sound declaration", () => {
  assert.deepEqual(problemsOfFeature(planMode), []);
});

test("planModeAtStart is a per-agent toggle, off in every preset", () => {
  assert.equal(option("planModeAtStart").kind, "toggle");
  assert.equal(option("planModeAtStart").perAgent, true);
  assert.deepEqual(option("planModeAtStart").presets, { littlewhale: false, deepseek: false, kilo: false, unsloth: false });
  assert.deepEqual(option("planModeAtStart").when, { option: "planMode", is: [true] });
});

test("an agent whose session would start in plan mode is refused: it is not implemented", () => {
  assert.throws(() => compileWith((agent) => ({ planMode: true, planModeAtStart: agent.id === "plan" })), { message: NOT_IMPLEMENTED });
});

test("with planModeAtStart off for every agent, the feature compiles as before", () => {
  assert.deepEqual(compileWith(() => ({ planMode: false, planModeAtStart: false })), {});
});
