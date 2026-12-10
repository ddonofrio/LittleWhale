import assert from "node:assert/strict";
import { test } from "node:test";
import { problemsOfFeature } from "../../definition/options.mjs";
import feature, { PLUGIN } from "./feature.mjs";
import { MODES } from "./rule.mjs";

test("the permission-modes feature is a sound declaration whose choices are the modes", () => {
  assert.deepEqual(problemsOfFeature(feature), []);
  assert.deepEqual(feature.options[0].choices.map((choice) => choice.id), MODES);
});

test("compile gives each agent's mode and the declarations of its tools, by preset", () => {
  const families = [{ tools: [{ id: "read", paths: ["file_path"], readOnly: true }, { id: "bash", commands: ["command"] }] }];
  const definition = { agents: [{ id: "lead", tools: ["read", "bash"] }, { id: "helper", tools: ["read"] }] };
  const out = feature.compile({ definition, options: { sessionModeOverride: true }, optionsFor: (agent) => ({ permissionMode: agent.id === "lead" ? "auto" : "full" }), families });
  assert.equal(out.root[0].name, PLUGIN);
  assert.deepEqual(out.root[0].config, {
    override: true,
    agents: {
      "lw-lead": { agentId: "lead", mode: "auto", tools: { read: { paths: ["file_path"], urls: [], commands: [], readOnly: true }, bash: { paths: [], urls: [], commands: ["command"], readOnly: false } } },
      "lw-helper": { agentId: "helper", mode: "full", tools: { read: { paths: ["file_path"], urls: [], commands: [], readOnly: true } } },
    },
  });
});
