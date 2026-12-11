import assert from "node:assert/strict";
import { test } from "node:test";
import { problemsOfFeature } from "../../definition/options.mjs";
import feature, { PLUGIN } from "./feature.mjs";

const families = [{ tools: [{ id: "read", paths: ["file_path"], readOnly: true }, { id: "write", paths: ["file_path"] }, { id: "bash", paths: ["workdir"], commands: ["command"] }] }];
const values = (preset) => Object.fromEntries(feature.options.map((option) => [option.id, option.presets[preset]]));

test("the edit-feedback feature is a sound declaration", () => {
  assert.deepEqual(problemsOfFeature(feature), []);
});

test("littlewhale turns diagnostics on and formatting off; the other presets turn both off", () => {
  assert.equal(values("littlewhale").diagnosticsAfterEdit, true);
  assert.equal(values("littlewhale").maxOtherFiles, 3);
  for (const preset of ["deepseek", "kilo", "unsloth"]) assert.equal(values(preset).diagnosticsAfterEdit, false);
  for (const preset of ["littlewhale", "deepseek", "kilo", "unsloth"]) assert.equal(values(preset).formatAfterEdit, "off");
  assert.equal(values("kilo").maxOtherFiles, 5);
});

test("compile mounts nothing when no agent formats or reads diagnostics", () => {
  const definition = { agents: [{ id: "lead", tools: ["write"] }] };
  const options = values("kilo");
  assert.deepEqual(feature.compile({ definition, options, optionsFor: () => options, paths: { environment: "/env" }, families }), {});
});

test("compile mounts the plugin with each agent's values and the tools that change files", () => {
  const definition = { agents: [{ id: "lead", tools: ["write"] }, { id: "helper", tools: [] }] };
  const options = values("littlewhale");
  const out = feature.compile({ definition, options, optionsFor: (agent) => (agent.id === "helper" ? { ...options, diagnosticsAfterEdit: false } : options), paths: { environment: "/env" }, families });
  const [row] = out.root;
  assert.equal(row.name, PLUGIN);
  assert.deepEqual(Object.keys(row.config.tools), ["write"]);
  assert.equal(row.config.agents["lw-lead"].diagnosticsAfterEdit, true);
  assert.equal(row.config.agents["lw-helper"].diagnosticsAfterEdit, false);
  assert.equal(row.config.folder, "/env");
});
