import assert from "node:assert/strict";
import { test } from "node:test";
import { problemsOfFeature } from "../../definition/options.mjs";
import feature, { PLUGIN } from "./feature.mjs";
import { ACTIONS, DETECTIONS, TAKE_AWAY_SPANS } from "./rules.mjs";

const option = (id) => feature.options.find((item) => item.id === id);

test("the feature is a sound declaration whose choices are the rules' values", () => {
  assert.deepEqual(problemsOfFeature(feature), []);
  assert.deepEqual(option("repeatDetection").choices.map((choice) => choice.id), DETECTIONS);
  assert.deepEqual(option("repeatAction").choices.map((choice) => choice.id), ACTIONS);
  assert.deepEqual(option("repeatTakeAwayFor").choices.map((choice) => choice.id), TAKE_AWAY_SPANS);
});

test("the presets reproduce DeepSeek Harness's reminder, Kilo Code's doom-loop question, and Unsloth Studio's skip", () => {
  const presets = (preset) => Object.fromEntries(feature.options.map((item) => [item.id, item.presets[preset]]));
  assert.deepEqual(presets("deepseek"), { repeatDetection: "consecutive", repeatAction: "remind", repeatThresholds: [{ count: 3 }, { count: 5 }, { count: 8 }], repeatForceFinalAfter: null, repeatFailedTakeAwayAt: null, repeatTakeAwayFor: "until-another-tool", repeatIgnore: [] });
  assert.deepEqual(presets("kilo"), { repeatDetection: "consecutive", repeatAction: "ask", repeatThresholds: [{ count: 3 }], repeatForceFinalAfter: null, repeatFailedTakeAwayAt: null, repeatTakeAwayFor: "until-another-tool", repeatIgnore: [] });
  assert.equal(presets("unsloth").repeatDetection, "earlier-success");
  assert.equal(presets("unsloth").repeatAction, "skip");
  assert.equal(presets("unsloth").repeatForceFinalAfter, 2);
  assert.equal(presets("unsloth").repeatFailedTakeAwayAt, null);
  assert.ok(presets("unsloth").repeatIgnore.includes("browser_*"));
});

test("LittleWhale's preset never refuses a call that succeeded, and takes a tool at the third identical call after two failures, until another tool runs", () => {
  const presets = Object.fromEntries(feature.options.map((item) => [item.id, item.presets.littlewhale]));
  assert.equal(presets.repeatDetection, "off");
  assert.equal(presets.repeatAction, "remind", "turned on by a person, LittleWhale's values still never refuse a call that succeeded");
  assert.deepEqual(presets.repeatThresholds, [{ count: 3 }], "and do nothing before the third");
  assert.equal(presets.repeatForceFinalAfter, null);
  assert.equal(presets.repeatFailedTakeAwayAt, 3);
  assert.equal(presets.repeatTakeAwayFor, "until-another-tool");
  assert.equal(option("repeatFailedTakeAwayAt").min, 2);
  assert.equal(option("repeatFailedTakeAwayAt").unlimited, true);
  assert.match(option("repeatFailedTakeAwayAt").help, /At 3, the call runs twice, and the third is denied/);
  assert.match(option("repeatFailedTakeAwayAt").help, /whatever counts as a repeat, Off included/);
});

test("compile mounts the plugin with sorted thresholds and the notice placement, and nothing when detection is off", () => {
  const definition = { options: { nudges: { noticePlacement: "user-message" } } };
  const options = {
    repeatDetection: "consecutive", repeatAction: "remind", repeatThresholds: [{ count: 5 }, { count: 3 }], repeatForceFinalAfter: null, repeatFailedTakeAwayAt: null, repeatTakeAwayFor: "until-another-tool", repeatIgnore: ["todo_*"],
  };
  assert.deepEqual(feature.compile({ definition, options }), {
    root: [{
      id: "littlewhale-repeated-calls",
      name: PLUGIN,
      config: { detection: "consecutive", action: "remind", thresholds: [3, 5], forceFinalAfter: null, takeAwayAt: null, takeAwayFor: "until-another-tool", ignore: ["todo_*"], placement: "user-message" },
    }],
  });
  assert.deepEqual(feature.compile({ definition, options: { ...options, repeatDetection: "off" } }), {});
  const takesWhenOff = feature.compile({ definition, options: { ...options, repeatDetection: "off", repeatFailedTakeAwayAt: 3 } });
  assert.equal(takesWhenOff.root[0].config.takeAwayAt, 3, "the tool is taken after failures with detection off too");
});
