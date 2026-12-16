// Unsloth Studio's recommended sampling settings for a model: load_inference_config in
// vendor/unsloth/studio/backend/utils/inference/inference_config.py, the model's own YAML file first, then its
// family's defaults. Unsloth then fills every field left from default.yaml and fixed fallbacks, for every model, as
// its own server's defaults; those say nothing about the model, so they are left out here, as the engine's
// `unsloth-families` table (engine/features/sampling/families.mjs) leaves them out: a field no file or family gives
// has no recommendation, and the provider keeps its own value. The data comes from unsloth-sampling.generated.json;
// see web/scripts/gen-unsloth-sampling.py.
import { readFileSync } from "node:fs";

const data = JSON.parse(readFileSync(new URL("./unsloth-sampling.generated.json", import.meta.url), "utf8"));

/** The settings LittleWhale offers, with their ranges. */
export const SAMPLING_FIELDS = [
  { key: "temperature", label: "Temperature", min: 0, max: 2, step: 0.05, integer: false },
  { key: "top_p", label: "Top P", min: 0, max: 1, step: 0.01, integer: false },
  { key: "top_k", label: "Top K", min: -1, max: 100, step: 1, integer: true },
  { key: "min_p", label: "Min P", min: 0, max: 1, step: 0.01, integer: false },
  { key: "presence_penalty", label: "Presence penalty", min: 0, max: 2, step: 0.1, integer: false },
];

/**
 * Unsloth's recommendation for one model id: only the fields its own YAML file or its family gives.
 * `source` says where it came from: the model's own YAML file, a family pattern, or nothing (`default`, no values).
 * @returns {{ values: Record<string, number>, source: { kind: "model", file: string } | { kind: "family", family: string } | { kind: "default" } }}
 */
export function unslothSampling(modelId) {
  const ownFile = ownYaml(modelId);
  const modelInference = ownFile ? data.files[ownFile] ?? {} : {};
  const family = familyOf(modelId);
  const familyParams = family ? data.families[family] : {};

  // load_inference_config's _get_param, without its last two steps: a model with its own YAML uses its values
  // first, then its family's.
  const values = {};
  for (const field of SAMPLING_FIELDS) {
    const own = modelInference[field.key];
    const value = typeof own === "number" ? own : familyParams[field.key];
    if (typeof value === "number" && Number.isFinite(value)) values[field.key] = value;
  }

  const source = ownFile && Object.keys(modelInference).length ? { kind: "model", file: ownFile } : family ? { kind: "family", family } : { kind: "default" };
  return { values, source };
}

/**
 * The best recommendation among the ids a model goes by at different providers: one from the model's own YAML
 * beats one from a family, which beats none.
 */
export function unslothSamplingForIds(modelIds) {
  const rank = { model: 0, family: 1, default: 2 };
  let best = null;
  for (const id of modelIds) {
    const result = unslothSampling(id);
    if (!best || rank[result.source.kind] < rank[best.source.kind]) best = result;
  }
  return best ?? unslothSampling("");
}

/** load_model_defaults and _has_specific_yaml: a MODEL_NAME_MAPPING alias, else a file named after the id. */
function ownYaml(modelId) {
  if (!modelId) return null;
  const mapped = data.mapping[modelId.toLowerCase()];
  if (mapped && mapped in data.files) return mapped;
  const exact = `${modelId.replaceAll("/", "_")}.yaml`;
  return exact in data.files ? exact : null;
}

/** get_family_inference_params: the first pattern, longest first, found in the id without its organization. */
function familyOf(modelId) {
  let normalized = modelId.toLowerCase();
  const slash = normalized.indexOf("/");
  if (slash !== -1) normalized = normalized.slice(slash + 1);
  return data.patterns.find((pattern) => normalized.includes(pattern) && Object.keys(data.families[pattern] ?? {}).length) ?? null;
}
