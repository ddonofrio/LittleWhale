import assert from "node:assert/strict";
import { test } from "node:test";
import { problemsOfFeature } from "../../definition/options.mjs";
import feature, { PLUGIN } from "./feature.mjs";

const agents = [{ id: "lead", name: "Lead" }, { id: "helper", name: "Helper" }];
const compile = (options, own = {}) => feature.compile({ definition: { providers: [], agents }, options, optionsFor: (agent) => ({ ...options, ...own[agent.id] }), routes: {} });
const rule = (where, match, replace = "", tool = "") => ({ where, tool, match, replace });

test("the feature is a sound declaration whose rules are per agent and empty in every preset", () => {
  assert.deepEqual(problemsOfFeature(feature), []);
  const [option] = feature.options;
  assert.equal(option.perAgent, true);
  assert.deepEqual(Object.values(option.presets), [[], [], [], []]);
});

test("with no rule for any agent nothing is mounted", () => {
  assert.deepEqual(compile({ rules: [] }), {});
});

test("compile mounts the plugin with each agent's usable rules", () => {
  const out = compile({ rules: [] }, { helper: { rules: [rule("text", "x")] } });
  assert.equal(out.root[0].name, PLUGIN);
  assert.deepEqual(out.root[0].config.table, { options: { rules: [] }, agents: { "lw-lead": { rules: [] }, "lw-helper": { rules: [{ rule: 1, where: "text", tool: "", match: "x", replace: "" }] } } });
  assert.deepEqual(out.notes, []);
});

test("a rule with a problem is left out, and a note names the agent and the problem once", () => {
  const out = compile({ rules: [rule("text", "("), rule("text", "a")] });
  assert.deepEqual(out.root[0].config.table.agents["lw-lead"].rules.map((item) => item.rule), [2]);
  assert.equal(out.notes.length, 2);
  assert.match(out.notes[0], /^The output sanitizer of Lead does not apply a rule: Rule 1's match "\(" is not a regular expression/);
});
