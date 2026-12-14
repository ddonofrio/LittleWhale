import assert from "node:assert/strict";
import { test } from "node:test";
import { problemsOfFeature } from "../../definition/options.mjs";
import toolTexts, { PLUGIN } from "./feature.mjs";

const DEFINITION = { agents: [{ id: "lead" }, { id: "critic" }] };
const RULE = { tool: "read", parameter: "", text: "Trained." };

test("the tool-texts feature is a sound declaration, empty in every preset", () => {
  assert.deepEqual(problemsOfFeature(toolTexts), []);
  assert.deepEqual(toolTexts.options[0].presets, { littlewhale: [], deepseek: [], kilo: [], unsloth: [] });
});

test("compile mounts the plugin and the transform only for the agents that have rules", () => {
  const out = toolTexts.compile({ definition: DEFINITION, optionsFor: (agent) => ({ toolTexts: agent.id === "lead" ? [RULE] : [] }) });
  assert.deepEqual(out.root, [{ id: "littlewhale-tool-texts", name: PLUGIN, config: { presets: ["lw-lead"] } }]);
  assert.equal(out.gateway.length, 1);
  assert.equal(out.gateway[0].applies({ fields: { toolTexts: "lw-lead" } }), true);
  assert.equal(out.gateway[0].applies({ fields: { toolTexts: "lw-critic" } }), false);
  assert.deepEqual(toolTexts.compile({ definition: DEFINITION, optionsFor: () => ({ toolTexts: [] }) }), {});
});
