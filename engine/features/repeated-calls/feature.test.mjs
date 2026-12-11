import assert from "node:assert/strict";
import { test } from "node:test";
import { problemsOfFeature } from "../../definition/options.mjs";
import feature, { PLUGIN } from "./feature.mjs";
import { ACTIONS, DETECTIONS } from "./rules.mjs";

const option = (id) => feature.options.find((item) => item.id === id);

test("the feature is a sound declaration whose choices are the rules' values", () => {
  assert.deepEqual(problemsOfFeature(feature), []);
  assert.deepEqual(option("repeatDetection").choices.map((choice) => choice.id), DETECTIONS);
  assert.deepEqual(option("repeatAction").choices.map((choice) => choice.id), ACTIONS);
});

test("the presets reproduce DeepSeek Harness's reminder, Kilo Code's doom-loop question, and Unsloth Studio's skip", () => {
  const presets = (preset) => Object.fromEntries(feature.options.map((item) => [item.id, item.presets[preset]]));
  assert.deepEqual(presets("deepseek"), { repeatDetection: "consecutive", repeatAction: "remind", repeatThresholds: [{ count: 3 }, { count: 5 }, { count: 8 }], repeatForceFinalAfter: null, repeatIgnore: [] });
  assert.deepEqual(presets("kilo"), { repeatDetection: "consecutive", repeatAction: "ask", repeatThresholds: [{ count: 3 }], repeatForceFinalAfter: null, repeatIgnore: [] });
  assert.equal(presets("unsloth").repeatDetection, "earlier-success");
  assert.equal(presets("unsloth").repeatAction, "skip");
  assert.equal(presets("unsloth").repeatForceFinalAfter, 2);
  assert.ok(presets("unsloth").repeatIgnore.includes("browser_*"));
});

test("compile mounts the plugin with sorted thresholds and the notice placement, and nothing when detection is off", () => {
  const definition = { options: { nudges: { noticePlacement: "user-message" } } };
  const options = { repeatDetection: "consecutive", repeatAction: "remind", repeatThresholds: [{ count: 5 }, { count: 3 }], repeatForceFinalAfter: null, repeatIgnore: ["todo_*"] };
  assert.deepEqual(feature.compile({ definition, options }), {
    root: [{ id: "littlewhale-repeated-calls", name: PLUGIN, config: { detection: "consecutive", action: "remind", thresholds: [3, 5], forceFinalAfter: null, ignore: ["todo_*"], placement: "user-message" } }],
  });
  assert.deepEqual(feature.compile({ definition, options: { ...options, repeatDetection: "off" } }), {});
});
