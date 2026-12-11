// What the harness form computes from the engine's option registry: the registry itself, the nearest preset and
// what changed from it, completing values, which options show for a search, `when`, and agents' own values.
import assert from "node:assert/strict";
import { test } from "node:test";
import { validValue } from "../../engine/definition/options.mjs";
import { PRESETS, matchPreset, presetValues } from "../../engine/definition/presets.mjs";
import { features, groupOf } from "../../engine/features/index.mjs";
import {
  missingControls,
  agentTabs,
  anyAgentValue,
  changedCounts,
  clearAgentValues,
  completeAgentOptions,
  completeOptions,
  effectiveFeatureValues,
  effectiveValue,
  featuresOf,
  nearestPreset,
  newRule,
  optionKey,
  optionRegistry,
  presetOptions,
  presetStatus,
  setAgentValue,
  valueText,
  visibleOptions,
  whenHolds,
  whenText,
} from "../public/harness-options.js";

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const S1 = "33333333-3333-4333-8333-333333333333";
const S2 = "44444444-4444-4444-8444-444444444444";

const ENGINE = optionRegistry(
  features.map((feature) => ({ id: feature.id, group: groupOf(feature.id), title: feature.title, summary: feature.summary, options: feature.options })),
  PRESETS.map((preset) => ({ ...preset, values: presetValues(features, preset.id) })),
);

/** A small registry of two groups, written out so each expectation can be read off it. */
const presetsOf = (values) => ["littlewhale", "deepseek", "kilo", "unsloth"].map((id) => ({ id, label: id === "littlewhale" ? "LittleWhale" : id, summary: `${id} in one line`, values: values(id) }));
const SMALL = optionRegistry(
  [
    {
      id: "steps",
      group: { id: "turns", title: "Turns" },
      title: "Step limit",
      summary: "How many steps a turn takes.",
      options: [
        { id: "maxSteps", kind: "number", min: 1, max: 100, unlimited: true, perAgent: true, label: "Steps per turn", help: "Then the agent must answer.", presets: {}, from: { deepseek: "none" } },
        { id: "counting", kind: "select", advanced: true, choices: [{ id: "requests", label: "Requests" }, { id: "calls", label: "Tool calls" }], label: "What counts", help: "A step is a request or a call." },
      ],
    },
    {
      id: "repair",
      group: { id: "tool-calls", title: "Tool calls" },
      title: "Text tool calls",
      summary: "Calls written as text.",
      options: [
        { id: "textCalls", kind: "toggle", label: "Run calls written as text", help: "Small models write them." },
        { id: "perStep", kind: "number", min: 1, max: 8, when: { option: "textCalls", is: [true] }, label: "Calls per step", help: "The rest wait." },
      ],
    },
  ],
  presetsOf((id) => ({
    steps: { maxSteps: { littlewhale: 20, deepseek: null, kilo: 50, unsloth: null }[id], counting: "requests" },
    repair: { textCalls: id === "littlewhale" || id === "unsloth", perStep: 8 },
  })),
);

test("the registry gives the groups in order, each feature's options without the source projects, and the presets", () => {
  assert.deepEqual(SMALL.groups.map((group) => [group.id, group.title, group.features.map((feature) => feature.id)]), [["turns", "Turns", ["steps"]], ["tool-calls", "Tool calls", ["repair"]]]);
  const [maxSteps] = SMALL.groups[0].features[0].options;
  assert.deepEqual(maxSteps, { id: "maxSteps", kind: "number", label: "Steps per turn", help: "Then the agent must answer.", min: 1, max: 100, unlimited: true, perAgent: true });
  assert.deepEqual(SMALL.presets.map((preset) => [preset.id, preset.summary]), presetsOf(() => ({})).map((preset) => [preset.id, preset.summary]));
  // The engine's registry names no source project anywhere but in the presets' labels.
  const text = JSON.stringify(ENGINE.groups);
  assert.equal(/"from"|"presets"/.test(text), false);
  assert.deepEqual(ENGINE.groups.map((group) => group.id), [...new Set(features.map((feature) => groupOf(feature.id)?.id ?? "other"))]);
  for (const preset of ENGINE.presets) assert.ok(preset.label && preset.summary, preset.id);
});

test("the nearest preset is the one fewest options differ from, LittleWhale's on a tie", () => {
  const littlewhale = presetOptions(SMALL, "littlewhale");
  assert.deepEqual(nearestPreset(SMALL, littlewhale), { preset: "littlewhale", label: "LittleWhale", changed: [] });
  assert.equal(presetStatus(nearestPreset(SMALL, littlewhale)), "LittleWhale values");
  const kilo = presetOptions(SMALL, "kilo");
  kilo.repair.perStep = 3;
  const near = nearestPreset(SMALL, kilo);
  assert.deepEqual([near.preset, near.changed], ["kilo", [{ featureId: "repair", optionId: "perStep" }]]);
  assert.equal(presetStatus(near), "kilo values, 1 changed");
  // unsloth differs in that one option too; littlewhale comes first.
  const tie = presetOptions(SMALL, "littlewhale");
  tie.steps.maxSteps = 30;
  assert.equal(nearestPreset(SMALL, tie).preset, "littlewhale");
  // A value left out differs.
  assert.equal(nearestPreset(SMALL, { steps: { maxSteps: 20 } }).changed.length, 3);
});

test("the nearest preset's changes are the engine's matchPreset's from that preset", () => {
  const values = presetOptions(ENGINE, "kilo");
  const [first, second] = featuresOf(ENGINE).filter((feature) => feature.options.some((option) => option.kind === "toggle"));
  for (const feature of [first, second]) {
    const toggle = feature.options.find((option) => option.kind === "toggle");
    values[feature.id][toggle.id] = !values[feature.id][toggle.id];
  }
  const near = nearestPreset(ENGINE, values);
  assert.equal(near.preset, "kilo");
  assert.deepEqual(near.changed, matchPreset(features, values, "kilo").changed);
  for (const preset of PRESETS) {
    const exact = nearestPreset(ENGINE, presetValues(features, preset.id));
    assert.equal(exact.changed.length, 0, preset.id);
    assert.equal(matchPreset(features, presetValues(features, preset.id), exact.preset).preset, exact.preset);
  }
});

test("changed options are counted by group and by feature", () => {
  const counts = changedCounts(SMALL, [{ featureId: "steps", optionId: "maxSteps" }, { featureId: "steps", optionId: "counting" }, { featureId: "repair", optionId: "perStep" }]);
  assert.deepEqual([...counts.groups], [["turns", 2], ["tool-calls", 1]]);
  assert.deepEqual([...counts.features], [["steps", 2], ["repair", 1]]);
});

test("a harness's values are completed from LittleWhale's, and what the registry lacks is dropped", () => {
  const complete = completeOptions(SMALL, { steps: { maxSteps: 7, gone: 1 }, removed: { x: 1 } });
  assert.deepEqual(complete, { steps: { maxSteps: 7, counting: "requests" }, repair: { textCalls: true, perStep: 8 } });
  assert.deepEqual(completeAgentOptions(SMALL, { [A]: { steps: { maxSteps: 3, counting: "calls" } }, [B]: { repair: { textCalls: false } } }), { [A]: { steps: { maxSteps: 3 } } });
  assert.deepEqual(Object.keys(completeOptions(ENGINE, {})), features.map((feature) => feature.id));
});

test("a search finds options by the words of their label, help, feature, and group, across groups", () => {
  const ids = (blocks) => blocks.flatMap((block) => block.options.map((option) => optionKey(block.feature.id, option.id)));
  assert.deepEqual(ids(visibleOptions(SMALL, { query: "STEP" })), ["steps/maxSteps", "repair/perStep"]);
  assert.deepEqual(ids(visibleOptions(SMALL, { query: "small models" })), ["repair/textCalls"]);
  assert.deepEqual(ids(visibleOptions(SMALL, { query: "tool calls wait" })), ["repair/perStep"], "a group's title and a help's words together");
  assert.deepEqual(ids(visibleOptions(SMALL, { query: "limit answer" })), ["steps/maxSteps"], "a feature's title");
  assert.deepEqual(visibleOptions(SMALL, { query: "nothing like this" }), []);
  // The engine's registry: every option found by a word of its own label.
  for (const feature of featuresOf(ENGINE)) {
    for (const option of feature.options) assert.ok(ids(visibleOptions(ENGINE, { query: option.label, advanced: true })).includes(optionKey(feature.id, option.id)), option.label);
  }
});

test("without a search, a group or a feature is shown; advanced options need All options or a change", () => {
  const ids = (blocks) => blocks.flatMap((block) => block.options.map((option) => optionKey(block.feature.id, option.id)));
  assert.deepEqual(ids(visibleOptions(SMALL, {})), ["steps/maxSteps"], "the first group, without its advanced option");
  assert.equal(visibleOptions(SMALL, {})[0].hidden, 1);
  assert.deepEqual(ids(visibleOptions(SMALL, { advanced: true })), ["steps/maxSteps", "steps/counting"]);
  assert.deepEqual(ids(visibleOptions(SMALL, { changed: new Set(["steps/counting"]) })), ["steps/maxSteps", "steps/counting"]);
  assert.deepEqual(ids(visibleOptions(SMALL, { selection: { group: "tool-calls" } })), ["repair/textCalls", "repair/perStep"]);
  assert.deepEqual(ids(visibleOptions(SMALL, { selection: { feature: "steps" }, advanced: true })), ["steps/maxSteps", "steps/counting"]);
  const changedOnly = visibleOptions(SMALL, { selection: { group: "tool-calls" }, changedOnly: true, changed: new Set(["repair/perStep"]) });
  assert.deepEqual(ids(changedOnly), ["repair/perStep"]);
  assert.deepEqual(visibleOptions(SMALL, { changedOnly: true }), [], "a feature with nothing changed is left out");
});

test("an option whose `when` does not hold is told apart, with what it needs in words", () => {
  const repair = SMALL.groups[1].features[0];
  const [textCalls, perStep] = repair.options;
  assert.equal(whenHolds(perStep, { textCalls: true }), true);
  assert.equal(whenHolds(perStep, { textCalls: false }), false);
  assert.equal(whenHolds(textCalls, {}), true);
  assert.equal(whenText(repair, perStep), "Used when “Run calls written as text” is On.");
  assert.equal(whenText(repair, textCalls), null);
  for (const feature of featuresOf(ENGINE)) {
    for (const option of feature.options.filter((item) => item.when)) assert.match(whenText(feature, option), /^Used when “.+” is .+\.$/, `${feature.id} ${option.id}`);
  }
});

test("values are said in words", () => {
  const [maxSteps, counting] = SMALL.groups[0].features[0].options;
  assert.equal(valueText(maxSteps, null), "No limit");
  assert.equal(valueText(maxSteps, 4), "4");
  assert.equal(valueText(counting, "calls"), "Tool calls");
  assert.equal(valueText({ kind: "toggle" }, false), "Off");
  assert.equal(valueText({ kind: "slider" }, 75), "75%");
  assert.equal(valueText({ kind: "list" }, ["a", "b"]), "a, b");
  assert.equal(valueText({ kind: "rules" }, [{}]), "1 rule");
});

test("For each agent has a tab for every agent and one per agent of the harness's swarms", () => {
  const swarms = [
    { id: S1, agents: [{ agentId: B }, { agentId: A }] },
    { id: S2, agents: [{ agentId: A }] },
  ];
  const agents = [{ id: A, name: "Coder" }, { id: B, name: "Reviewer" }];
  assert.deepEqual(agentTabs({ swarmIds: [S2, S1] }, swarms, agents), [{ id: null, label: "Every agent" }, { id: A, label: "Coder" }, { id: B, label: "Reviewer" }]);
  assert.deepEqual(agentTabs({ swarmIds: [] }, swarms, agents), [{ id: null, label: "Every agent" }]);
});

test("an agent's tab shows its own value, else the one for every agent", () => {
  const harness = { swarmIds: [], options: completeOptions(SMALL, { steps: { maxSteps: 20 } }), agentOptions: {} };
  assert.equal(effectiveValue(harness, A, "steps", "maxSteps"), 20, "same as every agent until set");
  assert.equal(anyAgentValue(harness, "steps"), false);
  setAgentValue(harness, A, "steps", "maxSteps", null);
  assert.equal(effectiveValue(harness, A, "steps", "maxSteps"), null, "an own value of null is kept");
  assert.equal(effectiveValue(harness, B, "steps", "maxSteps"), 20);
  assert.equal(effectiveValue(harness, null, "steps", "maxSteps"), 20);
  assert.deepEqual(effectiveFeatureValues(harness, A, "steps"), { maxSteps: null, counting: "requests" });
  assert.equal(anyAgentValue(harness, "steps"), true);
  setAgentValue(harness, A, "steps", "maxSteps", undefined);
  assert.deepEqual(harness.agentOptions, {}, "back to every agent's leaves nothing behind");
  setAgentValue(harness, A, "steps", "maxSteps", 5);
  setAgentValue(harness, B, "steps", "maxSteps", 6);
  setAgentValue(harness, B, "repair", "textCalls", false);
  clearAgentValues(harness, "steps");
  assert.deepEqual(harness.agentOptions, { [B]: { repair: { textCalls: false } } });
});

test("a new rule holds a value its option takes", () => {
  const rulesOptions = featuresOf(ENGINE).flatMap((feature) => feature.options.filter((option) => option.kind === "rules"));
  assert.ok(rulesOptions.length > 0);
  for (const option of rulesOptions) assert.ok(validValue(option, [newRule(option)]), option.id);
});

test("every option of the engine, and every field of a rules option, has a control in the form", () => {
  assert.deepEqual(missingControls(features), []);
  // A kind the form does not know is found, and so is a field of an unknown kind.
  assert.deepEqual(missingControls([{ id: "f", options: [{ id: "a", kind: "color" }, { id: "b", kind: "rules", fields: [{ id: "c", kind: "date" }] }] }]), ["f/a (color)", "f/b/c (date)"]);
});

test("a live harness's controls show only for the features its values turn on, an agent's own values first", async () => {
  const { costText, liveControls } = await import("../public/harness-options.js");
  const harness = {
    options: { "permission-modes": { permissionMode: "rules", sessionModeOverride: true }, "plan-mode": { planMode: false }, "goal-mode": { goals: true }, "compaction-triggers": {}, "file-history-revert": { fileHistory: "call-history", revert: false } },
    agentOptions: { a: { "plan-mode": { planMode: true } } },
  };
  assert.deepEqual(liveControls(harness, null), { permissionMode: true, startMode: "rules", planMode: false, goal: true, compact: true, workingDirectory: false, fileHistory: true, revert: false, transcriptImport: false });
  assert.equal(liveControls(harness, "a").planMode, true);
  assert.equal(costText({ requests: 2, tokens: { input: 10, output: 5 }, cost: 0.004, unpriced: ["local/m"], estimated: 0 }), "$0.0040 · 2 requests · 15 tokens; no price for local/m");
  assert.equal(costText(null), null);
});
