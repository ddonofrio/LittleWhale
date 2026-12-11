import assert from "node:assert/strict";
import { test } from "node:test";
import { problemsOfFeature } from "../../definition/options.mjs";
import clientTools, { PLUGIN } from "./feature.mjs";

const DEFINITION = { agents: [{ id: "lead", models: [{ providerId: "p", modelId: "m" }] }], swarms: [{ agents: [{ agentId: "lead", startOnLaunch: true }] }] };

test("the client-tools feature is a sound declaration, off in the presets of the projects that have no client tools", () => {
  assert.deepEqual(problemsOfFeature(clientTools), []);
  assert.deepEqual(clientTools.options[0].presets, { littlewhale: "round-trip", deepseek: "off", kilo: "off", unsloth: "end-turn" });
});

test("compile mounts the plugin with the agent's tools and puts them on its surface", () => {
  const out = clientTools.compile({ definition: DEFINITION, options: { clientToolMode: "round-trip", clientToolTimeoutSeconds: 600 }, client: { tools: [{ name: "where" }] }, families: [] });
  const [agent] = DEFINITION.agents;
  assert.deepEqual(out.preset(agent), [{ id: "littlewhale-client-tools", name: PLUGIN, config: { mode: "round-trip", timeoutSeconds: 600, tools: [{ name: "where", description: "", parameters: { type: "object", properties: {} } }] } }]);
  assert.deepEqual(out.tools(agent), { where: { from: "where" } });
  assert.deepEqual(out.notes, []);
  const none = clientTools.compile({ definition: DEFINITION, options: { clientToolMode: "round-trip", clientToolTimeoutSeconds: 600 }, families: [] });
  assert.deepEqual(none.preset(agent), []);
  assert.deepEqual(none.tools(agent), {});
});
