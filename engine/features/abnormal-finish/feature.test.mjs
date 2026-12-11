import assert from "node:assert/strict";
import { test } from "node:test";
import { problemsOfFeature } from "../../definition/options.mjs";
import feature, { PLUGIN } from "./feature.mjs";
import { REASONING_ONLY } from "./rules.mjs";

test("the abnormal-finish feature is a sound declaration whose choices are the rule's values", () => {
  assert.deepEqual(problemsOfFeature(feature), []);
  assert.deepEqual(feature.options[1].choices.map((choice) => choice.id), REASONING_ONLY);
});

test("compile mounts the plugin at the root with the options", () => {
  assert.deepEqual(feature.compile({ options: { emptyResponseRetries: 2, reasoningOnlyAnswer: "promote" } }), {
    root: [{ id: "littlewhale-abnormal-finish", name: PLUGIN, config: { emptyResponseRetries: 2, reasoningOnlyAnswer: "promote" } }],
  });
});
