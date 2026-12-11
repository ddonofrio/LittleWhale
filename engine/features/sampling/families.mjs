// Recommended sampling settings by model family, from two projects. Each function takes a model id and returns
// the settings in the definition's names (temperature, topP, topK, minP, presencePenalty), or an empty object for a
// model the project has no recommendation for.
//
// `kiloSampling` is ported from Kilo Code, packages/opencode/src/provider/transform.ts (temperature, topP, topK,
// GEMINI_MODELS_WITH_SAMPLING_DEFAULTS) and packages/opencode/src/kilocode/model-match.ts (isLing), commit
// 7c44bcc13dec1b7e04470da33e66284eaa30c6f9, MIT. The rules that depend on the provider id (DeepSeek V4 Flash on
// Kilo's own gateway) are left out: LittleWhale's providers are the user's own.
//
// `unslothSampling` is ported from Unsloth Studio, studio/backend/utils/inference/inference_config.py
// (get_family_inference_params, _QWEN3_THINKING_SAMPLING, _UI_RECOMMENDED_FIELDS, resolve_effective_sampling's
// Qwen3 overlay), commit 2453070ae4802f4e14ecffd10e593c613a1f70f8, AGPL-3.0. Its table is read from the vendored
// studio/backend/assets/configs/inference_defaults.json. A model's own YAML file and default.yaml are left out:
// an unknown model keeps the provider's own settings.
import { readFileSync } from "node:fs";

/** Kilo Code's Gemini models that take its sampling defaults. */
export const GEMINI_MODELS_WITH_SAMPLING_DEFAULTS = [
  /gemini-2[.-]5(?:[.-]|$)/,
  /gemini-3-(?:flash|pro)(?:[.-]|$)/,
  /gemini-3[.-]1(?:[.-]|$)/,
  /gemini-3[.-]5-flash(?!-lite)(?:[.-]|$)/,
];

/** Words that contain "ling" without naming a Ling model (Kilo Code's LING_EXCLUDES). */
export const LING_EXCLUDES = ["kling", "bling", "spelling", "multilingual"];

/** @param {string} id */
const isLing = (id) => id.includes("ling") && !LING_EXCLUDES.some((word) => id.includes(word));

/** @param {string} id */
const geminiWithDefaults = (id) => id.includes("gemini") && GEMINI_MODELS_WITH_SAMPLING_DEFAULTS.some((pattern) => pattern.test(id));

/**
 * Kilo Code's temperature, top P, and top K for a model id.
 * @param {string} modelId
 * @returns {{ temperature?: number, topP?: number, topK?: number }}
 */
export function kiloSampling(modelId) {
  const id = String(modelId).toLowerCase();
  const out = {};
  let temperature;
  if (id.includes("north-mini-code")) temperature = 1.0;
  else if (id.includes("claude")) temperature = undefined;
  else if (id.includes("gemini")) temperature = geminiWithDefaults(id) ? 1.0 : undefined;
  else if (id.includes("glm-4.6") || id.includes("glm-4.7") || id.includes("minimax-m2")) temperature = 1.0;
  else if (id.includes("kimi-k2")) temperature = ["thinking", "k2.", "k2p", "k2-5"].some((part) => id.includes(part)) ? 1.0 : 0.6;
  else if (isLing(id)) temperature = 0.3;
  if (temperature !== undefined) out.temperature = temperature;

  let topP;
  if (id.includes("gemini")) topP = geminiWithDefaults(id) ? 0.95 : undefined;
  else if (["minimax-m2", "kimi-k2.5", "kimi-k2p5", "kimi-k2-5"].some((part) => id.includes(part))) topP = 0.95;
  else if (isLing(id)) topP = 0.95;
  else if (["deepseek-v4-flash-0731", "deepseek-v4-flash:0731"].some((name) => id.includes(name))) topP = 0.95;
  if (topP !== undefined) out.topP = topP;

  let topK;
  if (id.includes("minimax-m2")) topK = ["m2.", "m25", "m21"].some((part) => id.includes(part)) ? 40 : 20;
  else if (id.includes("gemini")) topK = geminiWithDefaults(id) ? 64 : undefined;
  else if (isLing(id)) topK = 20;
  if (topK !== undefined) out.topK = topK;
  return out;
}

/** Unsloth Studio's family table, read once. */
const UNSLOTH = JSON.parse(readFileSync(new URL("../../../vendor/unsloth/studio/backend/assets/configs/inference_defaults.json", import.meta.url), "utf8"));

/** The fields Unsloth Studio recommends per model (_UI_RECOMMENDED_FIELDS), with their names here and their ranges. */
export const UNSLOTH_FIELDS = [
  { wire: "temperature", key: "temperature", min: 0, max: 2 },
  { wire: "top_p", key: "topP", min: 0, max: 1 },
  { wire: "top_k", key: "topK", min: -1, max: 100, integer: true },
  { wire: "min_p", key: "minP", min: 0, max: 1 },
  { wire: "presence_penalty", key: "presencePenalty", min: 0, max: 2 },
];

/** Unsloth Studio's Qwen3 settings with thinking on and off (_QWEN3_THINKING_SAMPLING). */
export const QWEN3_THINKING_SAMPLING = {
  true: { temperature: 0.6, topP: 0.95, topK: 20, minP: 0.0 },
  false: { temperature: 0.7, topP: 0.8, topK: 20, minP: 0.0 },
};

/**
 * The family pattern Unsloth Studio matches a model id to: the id lower-cased, without its `org/` prefix, and the
 * first pattern it contains, in the table's order (longest first).
 * @param {string} modelId
 * @returns {string | null}
 */
export function unslothFamily(modelId) {
  let normalized = String(modelId).toLowerCase();
  if (normalized.includes("/")) normalized = normalized.slice(normalized.indexOf("/") + 1);
  return UNSLOTH.patterns.find((pattern) => normalized.includes(pattern) && Object.keys(UNSLOTH.families[pattern] ?? {}).length) ?? null;
}

/**
 * Unsloth Studio's recommended settings for a model id, with the Qwen3 overlay when thinking is known.
 * @param {string} modelId
 * @param {boolean | null} thinking  whether the request thinks; null when unknown
 * @returns {Record<string, number>}
 */
export function unslothSampling(modelId, thinking = null) {
  const family = unslothFamily(modelId);
  const params = family ? UNSLOTH.families[family] : {};
  const out = {};
  for (const field of UNSLOTH_FIELDS) {
    let value = params[field.wire];
    if (typeof value !== "number" || typeof value === "boolean" || !Number.isFinite(value) || value < field.min || value > field.max) continue;
    out[field.key] = field.integer ? Math.trunc(value) : value;
  }
  if (thinking !== null && String(modelId).toLowerCase().includes("qwen3")) Object.assign(out, QWEN3_THINKING_SAMPLING[thinking]);
  return out;
}
