// What the model settings window (model-settings.js) shows and saves, as plain functions. A field's default is
// Unsloth Studio's recommendation for the model (web/unsloth-sampling.mjs); a field with none has no default: it
// starts empty, an empty field leaves the provider's own value, and any value typed in it is saved as typed.

/**
 * What a field's input starts with: the saved value, else the default, else nothing.
 * @param {{ key: string }} field
 * @param {Record<string, number>} defaults
 * @param {Record<string, number> | null} saved
 * @returns {string}
 */
export function startValue(field, defaults, saved) {
  const value = saved?.[field.key] ?? defaults[field.key];
  return value === undefined ? "" : String(value);
}

/**
 * The words beside a field: its default, or that the provider's own value applies.
 * @param {number | undefined} value  the field's default
 * @returns {string}
 */
export function defaultText(value) {
  return value === undefined ? "No default: the provider's own" : `Default: ${value}`;
}

/**
 * The line that says where the defaults come from.
 * @param {{ kind: "model" } | { kind: "family", family: string } | { kind: "default" }} source
 * @returns {string}
 */
export function sourceText(source) {
  if (source.kind === "model") return "Defaults recommended for this model.";
  if (source.kind === "family") return `Defaults recommended for the ${source.family} family.`;
  return "There is no recommendation for this model; an empty field leaves the provider's own value.";
}

/**
 * The values saved: each value typed that differs from its default, so a later Unsloth update still reaches the
 * rest. A field with no default keeps any value typed, since there is nothing for it to equal.
 * @param {{ key: string }[]} fields
 * @param {Record<string, number | null>} typed  each field's value as read from its input; null when empty or invalid
 * @param {Record<string, number>} defaults
 * @returns {Record<string, number>}
 */
export function valuesToSave(fields, typed, defaults) {
  const values = {};
  for (const field of fields) {
    const value = typed[field.key];
    if (value !== null && value !== undefined && value !== defaults[field.key]) values[field.key] = value;
  }
  return values;
}
