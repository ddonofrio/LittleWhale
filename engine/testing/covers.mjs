// The equivalence classes the registries require, named as engine/docs/testing.md names them, and `covers`, with
// which an end-to-end test names the classes it covers. It does not read test files or report coverage
// (coverage.mjs) and does not check the declarations themselves (definition/options.mjs).

import { PRESETS } from "../definition/presets.mjs";
import { features as registeredFeatures } from "../features/index.mjs";
import { families as registeredFamilies } from "../tools/index.mjs";

/** @typedef {import("../definition/types.mjs").Feature} Feature */
/** @typedef {import("../definition/types.mjs").ToolFamily} ToolFamily */
/** @typedef {import("../definition/types.mjs").Option} Option */
/** @typedef {{ id: string, on: import("../definition/types.mjs").TestedOn }} RequiredClass */

/** The classes of each option kind but `select`, whose classes are its choices. */
const KIND_CLASSES = {
  toggle: ["on", "off"],
  number: ["min", "typical", "max"],
  slider: ["min", "typical", "max"],
  text: ["empty", "set"],
  list: ["empty", "one", "many"],
  rules: ["empty", "one", "many"],
};

/**
 * An option's classes: `<feature>.<option>:<class>`, all tested on the scripted model.
 * @param {string} featureId
 * @param {Option} option
 * @returns {RequiredClass[]}
 */
export function classesOfOption(featureId, option) {
  const names = option.kind === "select" ? option.choices.map((choice) => choice.id) : [...(KIND_CLASSES[option.kind] ?? [])];
  if (option.kind === "number" && option.unlimited) names.push("unlimited");
  if (option.perAgent) names.push("per-agent");
  return names.map((name) => ({ id: `${featureId}.${option.id}:${name}`, on: "scripted" }));
}

/**
 * A feature's classes: its options' classes, then one per behavior (`<feature>#<behavior>`), tested where the
 * behavior says.
 * @param {Feature} feature
 * @returns {RequiredClass[]}
 */
export function classesOfFeature(feature) {
  return [
    ...feature.options.flatMap((option) => classesOfOption(feature.id, option)),
    ...(feature.behaviors ?? []).map((behavior) => ({ id: `${feature.id}#${behavior.id}`, on: behavior.on })),
  ];
}

/**
 * A tool family's classes: the classes each of its tools declares, as `tool.<tool>:<class>`.
 * @param {ToolFamily} family
 * @returns {RequiredClass[]}
 */
export function classesOfFamily(family) {
  return family.tools.flatMap((tool) => tool.classes.map((item) => ({ id: `tool.${tool.id}:${item.id}`, on: item.on })));
}

/**
 * The presets' classes, `preset:<id>`: a definition that names the preset opens and completes a turn.
 * @returns {RequiredClass[]}
 */
export function classesOfPresets() {
  return PRESETS.map((preset) => ({ id: `preset:${preset.id}`, on: "scripted" }));
}

/**
 * Every class the registries require, each once: the features', the families', and, once there is a feature for
 * a preset to give values to, the presets'.
 * @param {{ features: Feature[], families: ToolFamily[] }} registries
 * @returns {RequiredClass[]}
 */
export function requiredClasses({ features, families }) {
  const all = [...features.flatMap(classesOfFeature), ...families.flatMap(classesOfFamily), ...(features.length ? classesOfPresets() : [])];
  const seen = new Set();
  return all.filter((item) => !seen.has(item.id) && seen.add(item.id));
}

/**
 * A `covers` that checks ids against the given registries; tests of this module use it with made-up ones.
 * @param {{ features: Feature[], families: ToolFamily[] }} registries
 * @returns {(t: { diagnostic?: (line: string) => void }, ...ids: string[]) => void}
 */
export function coversFor(registries) {
  let known = null;
  return (t, ...ids) => {
    if (!t || typeof t !== "object") throw new Error('covers(t, ...ids) takes the test\'s context first: call it as covers(t, "<class id>") inside a test.');
    if (!ids.length) throw new Error("covers(t, ...ids) names no class. Name at least one class id the test covers.");
    known ??= new Set(requiredClasses(registries).map((item) => item.id));
    for (const id of ids) {
      if (!known.has(id)) {
        throw new Error(`${JSON.stringify(id)} is not an equivalence class of any feature, tool family, or preset. Check its spelling against the ids in engine/docs/testing.md, "Naming and coverage", or declare the class.`);
      }
    }
    t.diagnostic?.(`covers ${ids.join(", ")}`);
  };
}

/**
 * Name the classes a test covers. Called inside a `node:test` test; throws at once, naming the id, when an id is
 * not a class the registered features, tool families, or presets require. `npm run test:e2e:coverage` reads these
 * calls without running them, so pass the ids as string literals.
 */
export const covers = coversFor({ features: registeredFeatures, families: registeredFamilies });
