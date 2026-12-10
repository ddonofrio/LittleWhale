import assert from "node:assert/strict";
import { test } from "node:test";
import { problemsOfFeature } from "../../definition/options.mjs";
import feature, { PLUGIN } from "./feature.mjs";
import { auxiliaryRoute, smallModel } from "./rule.mjs";

const definition = { agents: [{ id: "a", models: [{ providerId: "p", modelId: "qwen3-8b" }, { providerId: "p", modelId: "gemini-2.0-flash" }, { providerId: "p", modelId: "gemini-2.5-flash" }] }] };
const routes = { p: "lw-p" };

test("the feature is a sound declaration; compile mounts the plugin with the route", () => {
  assert.deepEqual(problemsOfFeature(feature), []);
  assert.deepEqual(feature.compile({ definition, options: { auxiliaryModel: "p/tiny" }, routes }).root, [{ id: "littlewhale-auxiliary-model", name: PLUGIN, config: { route: { provider: "lw-p", model: "tiny" } } }]);
});

test("Kilo Code's family priority: Gemini Flash, then GPT nano, then Claude Haiku, the greatest id first", () => {
  assert.equal(smallModel(definition.agents[0].models).modelId, "gemini-2.5-flash");
  assert.equal(smallModel([{ providerId: "p", modelId: "claude-haiku-4" }, { providerId: "p", modelId: "gpt-5-nano" }]).modelId, "gpt-5-nano");
  assert.equal(smallModel([{ providerId: "p", modelId: "qwen3-8b" }]), null);
});

test("the option resolves to a route, or null for the agent's own model", () => {
  assert.equal(auxiliaryRoute("", definition, routes), null);
  assert.deepEqual(auxiliaryRoute("auto", definition, routes), { provider: "lw-p", model: "gemini-2.5-flash" });
  assert.deepEqual(auxiliaryRoute("p/org/model", definition, routes), { provider: "lw-p", model: "org/model" });
  assert.throws(() => auxiliaryRoute("q/model", definition, routes), /provider "q", which the definition does not have/);
  assert.throws(() => auxiliaryRoute("model", definition, routes), /is not "auto"/);
});
