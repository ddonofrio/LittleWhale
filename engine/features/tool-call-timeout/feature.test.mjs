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
  const definition = { options: {} };
  assert.deepEqual(feature.compile({ definition, options: { toolTimeout: 5 } }), { root: [{ id: "littlewhale-tool-call-timeout", name: PLUGIN, config: { toolTimeout: 5, unlimited: [] } }] });
  assert.equal(feature.compile({ definition, options: { toolTimeout: null } }).root[0].config.toolTimeout, null);
});

test("a command and a wait for one have no limit when they give the turn back by themselves", () => {
  const definition = { options: { "long-commands": { longCommands: true } } };
  assert.deepEqual(feature.compile({ definition, options: { toolTimeout: 5 } }).root[0].config.unlimited, ["bash", "pwsh", "job_output"]);
});
