import assert from "node:assert/strict";
import { test } from "node:test";
import { problemsOfFeature } from "../../definition/options.mjs";
import feature, { PLUGIN } from "./feature.mjs";
import { MODES } from "./rules.mjs";

const definition = {
  agents: [{ id: "lead", models: [{}] }, { id: "helper", models: [{}] }],
  swarms: [{ agents: [{ agentId: "lead", startOnLaunch: true }, { agentId: "helper", startOnLaunch: false }] }],
};
const options = (schema, structuredOutputMode = "tool") => ({ schema, structuredOutputMode, structuredOutputRetries: 2 });

test("the structured-output feature is a sound declaration whose modes are the rule's values", () => {
  assert.deepEqual(problemsOfFeature(feature), []);
  assert.deepEqual(feature.options[1].choices.map((choice) => choice.id), MODES);
});

test("with no schema the feature adds nothing", () => {
  assert.deepEqual(feature.compile({ definition, options: options("") }), {});
});

test("with a schema, the lead's preset gets the plugin, and in the tool modes the tool", () => {
  const out = feature.compile({ definition, options: options('{"type":"object"}') });
  assert.deepEqual(out.preset({ id: "lead" }), [{ id: "littlewhale-structured-output", name: PLUGIN, config: { preset: "lw-lead", schema: { type: "object" }, mode: "tool", retries: 2 } }]);
  assert.deepEqual(out.preset({ id: "helper" }), []);
  assert.deepEqual(out.tools({ id: "lead" }), { structured_output: { from: "structured_output" } });
  assert.deepEqual(out.tools({ id: "helper" }), {});
  assert.deepEqual(feature.compile({ definition, options: options('{"type":"object"}', "response-format") }).tools({ id: "lead" }), {});
});

test("a schema that is not an object schema is refused at compile", () => {
  assert.throws(() => feature.compile({ definition, options: options("[1]") }), /type is "object"/);
});
