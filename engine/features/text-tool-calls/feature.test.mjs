import assert from "node:assert/strict";
import { test } from "node:test";
import { problemsOfFeature } from "../../definition/options.mjs";
import feature, { PLUGIN } from "./feature.mjs";

test("the feature is a sound declaration; compile mounts the plugin and transform only when on", () => {
  assert.deepEqual(problemsOfFeature(feature), []);
  const definition = { providers: [], agents: [] };
  const on = feature.compile({ definition, options: { textToolCalls: true, maxTextCallsPerStep: 8 }, optionsFor: () => ({}), routes: {} });
  assert.equal(on.root[0].name, PLUGIN);
  assert.equal(on.root[0].config.maxTextCallsPerStep, 8);
  assert.deepEqual(on.gateway.map((transform) => transform.id), ["text-tool-calls"]);
  assert.deepEqual(feature.compile({ definition, options: { textToolCalls: false, maxTextCallsPerStep: 8 }, optionsFor: () => ({}), routes: {} }), {});
});
