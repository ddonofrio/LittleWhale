// The equivalence classes the registries require, and covers(), which a test names its classes with.
import assert from "node:assert/strict";
import { test } from "node:test";
import { classesOfFamily, classesOfFeature, classesOfOption, classesOfPresets, covers, coversFor, requiredClasses } from "./covers.mjs";

const presets = (value) => ({ littlewhale: value, deepseek: value, kilo: value, unsloth: value });
const scripted = (...ids) => ids.map((id) => ({ id, on: "scripted" }));

const feature = {
  id: "turns",
  title: "Turns",
  options: [
    { id: "nudge", kind: "toggle", presets: presets(true) },
    { id: "maxSteps", kind: "number", min: 1, max: 100, unlimited: true, perAgent: true, presets: presets(null) },
  ],
  behaviors: [
    { id: "refuses-past-budget", text: "A step past the budget is refused.", on: "scripted" },
    { id: "small-model-answers", text: "A small model answers in text when told to.", on: "live" },
  ],
  compile: () => ({}),
};
const family = {
  id: "screen",
  title: "Screen",
  tools: [
    { id: "click", classes: [{ id: "valid", on: "manual" }, { id: "invalid-arguments", on: "scripted" }] },
    { id: "type_text", classes: [{ id: "valid", on: "manual" }] },
  ],
  compile: () => ({}),
};

test("a toggle has the classes on and off", () => {
  assert.deepEqual(classesOfOption("f", { id: "o", kind: "toggle" }), scripted("f.o:on", "f.o:off"));
});

test("a select has one class per choice", () => {
  assert.deepEqual(classesOfOption("f", { id: "o", kind: "select", choices: [{ id: "remind" }, { id: "ask" }] }), scripted("f.o:remind", "f.o:ask"));
});

test("a number has min, typical, and max, and unlimited when it allows no limit", () => {
  assert.deepEqual(classesOfOption("f", { id: "o", kind: "number", min: 1, max: 9 }), scripted("f.o:min", "f.o:typical", "f.o:max"));
  assert.deepEqual(classesOfOption("f", { id: "o", kind: "number", min: 1, max: 9, unlimited: true }), scripted("f.o:min", "f.o:typical", "f.o:max", "f.o:unlimited"));
});

test("a slider has min, typical, and max", () => {
  assert.deepEqual(classesOfOption("f", { id: "o", kind: "slider", min: 0, max: 90 }), scripted("f.o:min", "f.o:typical", "f.o:max"));
});

test("a text has empty and set", () => {
  assert.deepEqual(classesOfOption("f", { id: "o", kind: "text" }), scripted("f.o:empty", "f.o:set"));
});

test("a list and a rules option have empty, one, and many", () => {
  assert.deepEqual(classesOfOption("f", { id: "o", kind: "list" }), scripted("f.o:empty", "f.o:one", "f.o:many"));
  assert.deepEqual(classesOfOption("f", { id: "o", kind: "rules", fields: [] }), scripted("f.o:empty", "f.o:one", "f.o:many"));
});

test("an option that may differ per agent adds per-agent", () => {
  assert.deepEqual(classesOfOption("f", { id: "o", kind: "toggle", perAgent: true }), scripted("f.o:on", "f.o:off", "f.o:per-agent"));
});

test("a feature's classes are its options' and its behaviors', each behavior tested where it says", () => {
  assert.deepEqual(classesOfFeature(feature), [
    ...scripted("turns.nudge:on", "turns.nudge:off", "turns.maxSteps:min", "turns.maxSteps:typical", "turns.maxSteps:max", "turns.maxSteps:unlimited", "turns.maxSteps:per-agent"),
    { id: "turns#refuses-past-budget", on: "scripted" },
    { id: "turns#small-model-answers", on: "live" },
  ]);
});

test("a family's classes are the classes each tool declares", () => {
  assert.deepEqual(classesOfFamily(family), [
    { id: "tool.click:valid", on: "manual" },
    { id: "tool.click:invalid-arguments", on: "scripted" },
    { id: "tool.type_text:valid", on: "manual" },
  ]);
});

test("each preset is a class", () => {
  assert.deepEqual(classesOfPresets(), scripted("preset:littlewhale", "preset:deepseek", "preset:kilo", "preset:unsloth"));
});

test("empty registries require no class", () => {
  assert.deepEqual(requiredClasses({ features: [], families: [] }), []);
});

test("the presets are required once there is a feature", () => {
  const ids = requiredClasses({ features: [feature], families: [] }).map((item) => item.id);
  assert.deepEqual(ids.slice(-4), ["preset:littlewhale", "preset:deepseek", "preset:kilo", "preset:unsloth"]);
  assert.equal(requiredClasses({ features: [], families: [family] }).some((item) => item.id.startsWith("preset:")), false);
});

test("the required classes are the features', then the families', then the presets', each once", () => {
  const required = requiredClasses({ features: [feature], families: [family, family] });
  assert.deepEqual(required, [...classesOfFeature(feature), ...classesOfFamily(family), ...classesOfPresets()]);
});

/** A stand-in for node:test's context that records diagnostics. */
const context = () => {
  const lines = [];
  return { name: "a test", diagnostic: (line) => lines.push(line), lines };
};

test("covers accepts required classes and records them on the test", () => {
  const coversHere = coversFor({ features: [feature], families: [family] });
  const t = context();
  coversHere(t, "turns.nudge:on", "tool.click:valid");
  assert.deepEqual(t.lines, ["covers turns.nudge:on, tool.click:valid"]);
});

test("covers throws at once, naming an id that is not a required class", () => {
  const coversHere = coversFor({ features: [feature], families: [] });
  assert.throws(() => coversHere(context(), "turns.nudge:on", "turns.nudge:maybe"), {
    message: '"turns.nudge:maybe" is not an equivalence class of any feature, tool family, or preset. Check its spelling against the ids in engine/docs/testing.md, "Naming and coverage", or declare the class.',
  });
});

test("covers needs the test context and at least one id", () => {
  const coversHere = coversFor({ features: [feature], families: [] });
  assert.throws(() => coversHere("turns.nudge:on"), { message: "covers(t, ...ids) takes the test's context first: call it as covers(t, \"<class id>\") inside a test." });
  assert.throws(() => coversHere(context()), { message: "covers(t, ...ids) names no class. Name at least one class id the test covers." });
});

test("covers checks against the registered features and families", () => {
  assert.throws(() => covers(context(), "nothing.here:on"), /"nothing\.here:on" is not an equivalence class/);
});
