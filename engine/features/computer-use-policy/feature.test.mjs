import assert from "node:assert/strict";
import { test } from "node:test";
import { problemsOfFeature } from "../../definition/options.mjs";
import feature from "./feature.mjs";
import { COORDINATE_SETTINGS, DEFAULT_OPTIONS } from "./rules.mjs";

test("the computer-use-policy feature is a sound declaration whose choices are the rules' values", () => {
  assert.deepEqual(problemsOfFeature(feature), []);
  assert.deepEqual(feature.options.find((option) => option.id === "computerCoordinates").choices.map((choice) => choice.id), COORDINATE_SETTINGS);
});

test("the littlewhale values are the defaults the family uses without the feature, and every preset keeps computer use off", () => {
  for (const option of feature.options) {
    assert.deepEqual(option.presets.littlewhale, DEFAULT_OPTIONS[option.id], option.id);
  }
  assert.deepEqual(feature.options.find((option) => option.id === "computerUse").presets, { littlewhale: false, deepseek: false, kilo: false, unsloth: false });
});

test("the feature mounts nothing: the computer family applies it", () => {
  assert.deepEqual(feature.compile({}), {});
});
