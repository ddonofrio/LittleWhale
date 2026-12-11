// The presets: names for sets of option values. `littlewhale` is tuned for small models; `deepseek`, `kilo`, and
// `unsloth` reproduce those harnesses. This module gives a preset's values and says which preset a set of values
// matches. It does not check values (options.mjs, check.mjs) and holds no option of its own: each feature declares
// its options' preset values.

/** @typedef {import("./types.mjs").Feature} Feature */

/** The presets, in the order a client shows them, each with a line a client shows beside its label. */
export const PRESETS = [
  { id: "littlewhale", label: "LittleWhale", summary: "Tuned for small models: tight limits, repairs of their mistakes, and nudges back to work." },
  { id: "deepseek", label: "DeepSeek Harness", summary: "Behaves as DeepSeek Harness does; what it lacks is off." },
  { id: "kilo", label: "Kilo Code", summary: "Behaves as Kilo Code does; what it lacks is off." },
  { id: "unsloth", label: "Unsloth Studio", summary: "Behaves as Unsloth Studio does; what it lacks is off." },
];

/** The preset a definition takes its options from when it names none. */
export const DEFAULT_PRESET = "littlewhale";

/**
 * Every option of every feature with a preset's values, copied so the caller may change them.
 * @param {Feature[]} features
 * @param {string} presetId
 * @returns {Record<string, Record<string, unknown>>}  feature id → option id → value
 */
export function presetValues(features, presetId) {
  if (!PRESETS.some((preset) => preset.id === presetId)) {
    throw new Error(`There is no preset ${JSON.stringify(presetId)}. Use one of ${PRESETS.map((preset) => preset.id).join(", ")}.`);
  }
  return Object.fromEntries(
    features.map((feature) => [feature.id, Object.fromEntries(feature.options.map((option) => [option.id, structuredClone(option.presets[presetId])]))]),
  );
}

/**
 * Which preset a set of option values matches, and which options differ from a given preset, so a client can mark
 * them as changed. When several presets match, the given one wins, then the first in `PRESETS`.
 * @param {Feature[]} features
 * @param {Record<string, Record<string, unknown>>} options  feature id → option id → value
 * @param {string} [against]  the preset `changed` is measured from
 * @returns {{ preset: string | null, changed: { featureId: string, optionId: string }[] }}
 */
export function matchPreset(features, options, against = DEFAULT_PRESET) {
  const differences = (presetId) => {
    const changed = [];
    for (const feature of features) {
      for (const option of feature.options) {
        const value = options?.[feature.id]?.[option.id];
        if (!Object.hasOwn(options?.[feature.id] ?? {}, option.id) || !same(value, option.presets[presetId])) {
          changed.push({ featureId: feature.id, optionId: option.id });
        }
      }
    }
    return changed;
  };
  const changed = differences(against);
  const order = [against, ...PRESETS.map((preset) => preset.id).filter((id) => id !== against)];
  const preset = order.find((id) => (id === against ? changed : differences(id)).length === 0) ?? null;
  return { preset, changed };
}

/** Whether two JSON values are equal. */
function same(a, b) {
  if (a === b) return true;
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((item, index) => same(item, b[index]));
  if (a && b && typeof a === "object" && typeof b === "object" && !Array.isArray(b)) {
    const keys = Object.keys(a);
    return keys.length === Object.keys(b).length && keys.every((key) => Object.hasOwn(b, key) && same(a[key], b[key]));
  }
  return false;
}
