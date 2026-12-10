// The presets: their ids and labels, the values each gives every option, and which preset a set of values matches.
import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_PRESET, PRESETS, matchPreset, presetValues } from "./presets.mjs";

const features = [
  {
    id: "turns",
    title: "Turns",
    options: [
      { id: "maxSteps", kind: "number", min: 1, max: 100, unlimited: true, presets: { littlewhale: 20, deepseek: null, kilo: 50, unsloth: null } },
      { id: "nudge", kind: "toggle", presets: { littlewhale: true, deepseek: false, kilo: false, unsloth: false } },
    ],
    compile: () => ({}),
  },
  {
    id: "names",
    title: "Names",
    options: [{ id: "list", kind: "list", presets: { littlewhale: ["a"], deepseek: [], kilo: [], unsloth: [] } }],
    compile: () => ({}),
  },
];

test("there are four presets, each with a one-line summary, and LittleWhale's is the default", () => {
  assert.deepEqual(PRESETS.map(({ id, label }) => ({ id, label })), [
    { id: "littlewhale", label: "LittleWhale" },
    { id: "deepseek", label: "DeepSeek Harness" },
    { id: "kilo", label: "Kilo Code" },
    { id: "unsloth", label: "Unsloth Studio" },
  ]);
  for (const preset of PRESETS) assert.ok(typeof preset.summary === "string" && preset.summary.length > 0 && !preset.summary.includes("\n"), `${preset.id} has a one-line summary`);
  assert.equal(DEFAULT_PRESET, "littlewhale");
});

test("a preset's values give every option of every feature", () => {
  assert.deepEqual(presetValues(features, "kilo"), { turns: { maxSteps: 50, nudge: false }, names: { list: [] } });
  assert.deepEqual(presetValues(features, "littlewhale"), { turns: { maxSteps: 20, nudge: true }, names: { list: ["a"] } });
});

test("a preset's values are copies that a caller may change", () => {
  const values = presetValues(features, "littlewhale");
  values.names.list.push("b");
  assert.deepEqual(features[1].options[0].presets.littlewhale, ["a"]);
});

test("asking for an unknown preset throws, naming the presets", () => {
  assert.throws(() => presetValues(features, "other"), { message: 'There is no preset "other". Use one of littlewhale, deepseek, kilo, unsloth.' });
});

test("values equal to a preset match it and nothing is changed", () => {
  assert.deepEqual(matchPreset(features, presetValues(features, "kilo"), "kilo"), { preset: "kilo", changed: [] });
});

test("values equal to another preset match it and list what differs from the given one", () => {
  assert.deepEqual(matchPreset(features, presetValues(features, "kilo"), "littlewhale"), {
    preset: "kilo",
    changed: [{ featureId: "turns", optionId: "maxSteps" }, { featureId: "turns", optionId: "nudge" }, { featureId: "names", optionId: "list" }],
  });
});

test("values that match no preset give null and the options that differ from the given preset", () => {
  const values = presetValues(features, "littlewhale");
  values.turns.maxSteps = 7;
  assert.deepEqual(matchPreset(features, values), { preset: null, changed: [{ featureId: "turns", optionId: "maxSteps" }] });
});

test("the given preset wins when several presets have the same values", () => {
  const same = [{ id: "x", title: "X", options: [{ id: "y", kind: "toggle", presets: { littlewhale: true, deepseek: true, kilo: true, unsloth: true } }], compile: () => ({}) }];
  assert.equal(matchPreset(same, { x: { y: true } }, "unsloth").preset, "unsloth");
  assert.equal(matchPreset(same, { x: { y: true } }).preset, "littlewhale");
});

test("an option missing from the values differs from every preset", () => {
  assert.deepEqual(matchPreset(features, { turns: { maxSteps: 20, nudge: true } }), { preset: null, changed: [{ featureId: "names", optionId: "list" }] });
});
