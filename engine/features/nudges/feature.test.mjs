import assert from "node:assert/strict";
import { test } from "node:test";
import { problemsOfFeature } from "../../definition/options.mjs";
import feature, { PLUGIN } from "./feature.mjs";
import { PLACEMENTS } from "./notices.mjs";

test("the feature is a sound declaration whose placements are the notices module's", () => {
  assert.deepEqual(problemsOfFeature(feature), []);
  assert.deepEqual(feature.options.find((option) => option.id === "noticePlacement").choices.map((choice) => choice.id), PLACEMENTS);
});

test("the unsloth preset nudges as Studio's interface does; deepseek and kilo do not nudge", () => {
  const presets = (preset) => Object.fromEntries(feature.options.map((option) => [option.id, option.presets[preset]]));
  assert.deepEqual(presets("unsloth"), { actNudge: true, toolErrorNudge: true, noticePlacement: "tool-result" });
  assert.deepEqual(presets("deepseek"), { actNudge: false, toolErrorNudge: false, noticePlacement: "user-message" });
  assert.deepEqual(presets("kilo"), { actNudge: false, toolErrorNudge: false, noticePlacement: "user-message" });
});

test("compile mounts the plugin with each agent's tools by preset", () => {
  const definition = { agents: [{ id: "lead", tools: ["read", "grep"] }, { id: "helper", tools: [] }] };
  assert.deepEqual(feature.compile({ definition, options: { actNudge: true, toolErrorNudge: false, noticePlacement: "tool-result" } }), {
    root: [{ id: "littlewhale-nudges", name: PLUGIN, config: { actNudge: true, toolErrorNudge: false, placement: "tool-result", tools: { "lw-lead": ["read", "grep"], "lw-helper": [] } } }],
  });
});
