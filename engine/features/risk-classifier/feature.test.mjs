import assert from "node:assert/strict";
import { test } from "node:test";
import { problemsOfFeature } from "../../definition/options.mjs";
import feature, { PLUGIN } from "./feature.mjs";

test("the risk-classifier feature is a sound declaration", () => {
  assert.deepEqual(problemsOfFeature(feature), []);
});

test("compile mounts the plugin with the declarations of the agents' tools", () => {
  const families = [{ tools: [{ id: "bash", commands: ["command"] }, { id: "read", readOnly: true }] }];
  const out = feature.compile({ definition: { agents: [{ tools: ["bash"] }] }, families });
  assert.deepEqual(out.root, [{ id: "littlewhale-risk-classifier", name: PLUGIN, config: { tools: { bash: { paths: [], urls: [], commands: ["command"], readOnly: false } } } }]);
});
