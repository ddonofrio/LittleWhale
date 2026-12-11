import assert from "node:assert/strict";
import { test } from "node:test";
import { problemsOfFeature } from "../../definition/options.mjs";
import presentation, { executorSettings, PRESENTATIONS } from "./feature.mjs";

test("the tool-presentation feature is a sound declaration whose choices are the presentations", () => {
  assert.deepEqual(problemsOfFeature(presentation), []);
  assert.deepEqual(presentation.options[0].choices.map((choice) => choice.id), PRESENTATIONS);
});

test("every preset presents tools natively", () => {
  assert.deepEqual(presentation.options[0].presets, { littlewhale: "native", deepseek: "native", kilo: "native", unsloth: "native" });
});

test("ptc sets the program executor, and native sets nothing", () => {
  assert.deepEqual(executorSettings("ptc"), { presentation: "ptc" });
  assert.deepEqual(executorSettings("native"), {});
});

test("compile gives each agent the settings of its own presentation", () => {
  const out = presentation.compile({ optionsFor: (agent) => ({ toolPresentation: agent.id === "coder" ? "ptc" : "native" }) });
  assert.deepEqual(out.executor({ id: "coder" }), { presentation: "ptc" });
  assert.deepEqual(out.executor({ id: "lead" }), {});
});
