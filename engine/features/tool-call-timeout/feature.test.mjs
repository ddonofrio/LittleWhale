import assert from "node:assert/strict";
import { test } from "node:test";
import { problemsOfFeature } from "../../definition/options.mjs";
import feature, { PLUGIN } from "./feature.mjs";

test("the tool-call-timeout feature is a sound declaration", () => {
  assert.deepEqual(problemsOfFeature(feature), []);
});

test("the presets: littlewhale and unsloth stop a call after 300 seconds, deepseek and kilo set no limit", () => {
  assert.deepEqual(feature.options[0].presets, { littlewhale: 300, deepseek: null, kilo: null, unsloth: 300 });
});

test("compile mounts the plugin at the root with the limit in seconds, or null for none", () => {
  assert.deepEqual(feature.compile({ options: { toolTimeout: 5 } }), { root: [{ id: "littlewhale-tool-call-timeout", name: PLUGIN, config: { toolTimeout: 5 } }] });
  assert.equal(feature.compile({ options: { toolTimeout: null } }).root[0].config.toolTimeout, null);
});
