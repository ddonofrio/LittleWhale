// The checks of an agent's fields and of a harness's options, which the server saves by and a training's version
// is checked with.
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createEngine } from "../../engine/index.mjs";
import { optionProblems, toAgentFields } from "../item-checks.mjs";

const MODEL = { providerId: "99999999-9999-4999-8999-999999999999", modelId: "tiny-model" };

test("toAgentFields refuses an agent over its limits", () => {
  const at = (length) => "x".repeat(length);
  const models = (count) => Array.from({ length: count }, (_, i) => ({ ...MODEL, modelId: `tiny-model-${i}` }));
  const tools = (count) => Array.from({ length: count }, (_, i) => `test/tool-${i}.json`);
  const prompts = (count) => Array.from({ length: count }, (_, i) => ({ path: `test/prompt-${i}.md` }));
  const limits = [
    ["name", at(80), at(81)],
    ["description", at(500), at(501)],
    ["toolDescription", at(1000), at(1001)],
    ["models", models(8), models(9)],
    ["tools", tools(300), tools(301)],
    ["prompts", prompts(100), prompts(101)],
    ["prompts", [{ text: at(100_000) }, { text: at(100_000) }], [{ text: at(100_000) }, { text: at(100_001) }]],
  ];
  for (const [field, within, over] of limits) {
    assert.ok(toAgentFields({ [field]: within }), `${field} at its limit is taken`);
    assert.equal(toAgentFields({ [field]: over }), null, `${field} over its limit is refused`);
  }
  assert.equal(toAgentFields({ models: [{ ...MODEL, effort: "a lot" }] }), null, "an effort off the scale is refused");
  assert.equal(toAgentFields({ models: [{ ...MODEL, providerId: "local" }] }), null, "a provider that is not an id is refused");
  assert.equal(toAgentFields([]), null);
  const [ONE, TWO] = [MODEL.providerId, "88888888-8888-4888-8888-888888888888"];
  assert.deepEqual(toAgentFields({ launches: [ONE, TWO, ONE] }).launches, [ONE, TWO], "an agent it may launch is kept once");
  assert.deepEqual(toAgentFields({ launches: [] }).launches, [], "none is not any");
  for (const any of [{}, { launches: null }]) assert.ok(!Object.hasOwn(toAgentFields(any), "launches"), "any is not stored");
  for (const wrong of ["all", ["coder"], [7]]) assert.equal(toAgentFields({ launches: wrong }), null, "what is no list of agents is refused");
  const fields = toAgentFields({ name: "  Coder ", models: [MODEL, MODEL], prompts: [{ path: "a.md" }, { path: "a.md" }, { text: "  " }] });
  assert.equal(fields.name, "Coder");
  assert.deepEqual(fields.models, [{ ...MODEL, name: MODEL.modelId, vendor: "", providerName: "", effort: null }], "a model that repeats is kept once");
  assert.deepEqual(fields.prompts, [{ path: "a.md" }], "a library prompt is kept once and a blank text dropped");
});

test("optionProblems names an unknown option and an agent value of an option not marked per agent", async (t) => {
  const home = await mkdtemp(join(tmpdir(), "littlewhale-item-checks-"));
  const started = await createEngine({ home });
  t.after(async () => {
    await started.close();
    await rm(home, { recursive: true, force: true });
  });
  const options = started.options().flatMap((feature) => feature.options.map((option) => ({ feature: feature.id, option })));
  const shared = options.find(({ option }) => option.perAgent !== true && option.kind === "toggle");
  const own = options.find(({ option }) => option.perAgent === true && option.kind === "toggle");
  const agentId = "33333333-3333-4333-8333-333333333333";

  const unknown = optionProblems(started, { options: { [shared.feature]: { noSuchOption: true } }, agentOptions: {} });
  assert.equal(unknown.length, 1);
  assert.match(unknown[0].path, /^options\b/);
  assert.match(unknown[0].message, /has no option "?noSuchOption"?/);

  const forEveryAgent = optionProblems(started, { options: {}, agentOptions: { [agentId]: { [shared.feature]: { [shared.option.id]: true } } } });
  assert.equal(forEveryAgent.length, 1);
  assert.match(forEveryAgent[0].path, /^agentOptions\b/);
  assert.match(forEveryAgent[0].message, /is the same for every agent/);

  assert.deepEqual(optionProblems(started, { options: { [shared.feature]: { [shared.option.id]: true } }, agentOptions: { [agentId]: { [own.feature]: { [own.option.id]: true } } } }), [], "valid values have no problem");
});
