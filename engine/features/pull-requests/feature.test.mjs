import assert from "node:assert/strict";
import { test } from "node:test";
import { problemsOfFeature } from "../../definition/options.mjs";
import feature from "./feature.mjs";
import { DEFAULTS } from "./settings.mjs";

test("the pull-requests feature is a sound declaration with the same value in every preset", () => {
  assert.deepEqual(problemsOfFeature(feature), []);
  for (const option of feature.options) {
    assert.deepEqual(new Set(Object.values(option.presets)), new Set([DEFAULTS[option.id]]), option.id);
  }
  assert.deepEqual(feature.compile({}), {});
});
