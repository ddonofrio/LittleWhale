import assert from "node:assert/strict";
import { test } from "node:test";
import { problemsOfFeature, validValue } from "../../definition/options.mjs";
import toolAliases, { hideTransform, PLUGIN } from "./feature.mjs";
import { FIELD } from "./rules.mjs";

const AGENTS = [
  { id: "lead", name: "Lead", tools: ["read"] },
  { id: "helper", name: "Helper", tools: ["read"] },
];
const DEFINITION = { agents: AGENTS };
const FAMILIES = [{ id: "files", tools: [{ id: "read" }, { id: "write" }] }];

const ALIAS = { name: "open_page", description: "Open a page.", parameters: '{"type":"object","properties":{"title":{"type":"string"}}}', calls: "read", arguments: '{"file_path":"{title}.md"}', replaces: true };

/** compile with the given aliases for the lead only. */
const compiled = (aliases) => toolAliases.compile({ definition: DEFINITION, optionsFor: (agent) => ({ aliases: agent.id === "lead" ? aliases : [] }), families: FAMILIES });

test("the tool-aliases feature is a sound declaration, per agent, with no alias in any preset", () => {
  assert.deepEqual(problemsOfFeature(toolAliases), []);
  const [option] = toolAliases.options;
  assert.equal(option.perAgent, true);
  assert.deepEqual(option.presets, { littlewhale: [], deepseek: [], kilo: [], unsloth: [] });
});

test("an alias's description may be as long as any tool's description", () => {
  const [option] = toolAliases.options;
  assert.equal(validValue(option, [{ ...ALIAS, description: "d".repeat(20_000) }]), true);
});

test("compile mounts the plugin and the alias for the agent that has it only, with the transform under replaces", () => {
  const out = compiled([ALIAS]);
  const [lead, helper] = AGENTS;
  const [row] = out.preset(lead);
  assert.equal(row.name, PLUGIN);
  assert.deepEqual(row.config.hide, ["read"]);
  assert.deepEqual(row.config.aliases[0].arguments, { file_path: "{title}.md" });
  assert.deepEqual(out.tools(lead), { open_page: { from: "open_page" } });
  assert.deepEqual(out.preset(helper), []);
  assert.deepEqual(out.tools(helper), {});
  assert.deepEqual(out.gateway, [hideTransform]);
  assert.deepEqual(compiled([{ ...ALIAS, replaces: false }]).gateway, []);
  assert.deepEqual(compiled([]), {});
});

test("each alias of an agent is declared as its target with its templates, and another agent declares none", () => {
  const declare = (agent) => toolAliases.declareTools({ definition: DEFINITION, optionsFor: (one) => ({ aliases: one.id === "lead" ? [ALIAS] : [] }), families: FAMILIES, agent });
  const [lead, helper] = AGENTS;
  assert.deepEqual(declare(lead), { open_page: { as: { tool: "read", arguments: { file_path: "{title}.md" } } } });
  assert.deepEqual(declare(helper), {});
});

test("compile refuses a rule that does not read, naming the agent", () => {
  assert.throws(() => compiled([{ ...ALIAS, parameters: "not json" }]), /The tool alias "open_page" of Lead: its parameters are not JSON/);
});

test("the transform applies only to a request whose fields name tools to hide", () => {
  assert.equal(hideTransform.applies({ fields: {} }), false);
  assert.equal(hideTransform.applies({ fields: { [FIELD]: { hide: [] } } }), false);
  const context = { fields: { [FIELD]: { hide: ["read"] } } };
  assert.equal(hideTransform.applies(context), true);
  const body = hideTransform.request({ tools: [{ type: "function", function: { name: "read" } }, { type: "function", function: { name: "open_page" } }] }, context);
  assert.deepEqual(body.tools.map((tool) => tool.function.name), ["open_page"]);
});
