import assert from "node:assert/strict";
import { test } from "node:test";
import { problemsOfFeature } from "../../definition/options.mjs";
import feature, { PLUGIN } from "./feature.mjs";

test("the read-before-edit feature is a sound declaration", () => {
  assert.deepEqual(problemsOfFeature(feature), []);
});

test("only the littlewhale preset requires a read before an edit", () => {
  assert.deepEqual(feature.options[0].presets, { littlewhale: true, deepseek: false, kilo: false, unsloth: false });
});

test("compile mounts one root row with the harness's value and each agent's", () => {
  const definition = { agents: [{ id: "lead" }, { id: "helper" }] };
  const out = feature.compile({ definition, options: { requireReadBeforeEdit: true }, optionsFor: (agent) => ({ requireReadBeforeEdit: agent.id === "lead" }) });
  assert.deepEqual(out, {
    root: [{ id: "littlewhale-read-before-edit", name: PLUGIN, config: { on: true, agents: { "lw-lead": { on: true }, "lw-helper": { on: false } } } }],
  });
});
