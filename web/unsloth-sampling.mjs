// Unsloth Studio's recommended sampling settings for a model, resolved the way its Chat UI shows them:
// load_inference_config in vendor/unsloth/studio/backend/utils/inference/inference_config.py, whose values the UI
// adopts through mergeBackendRecommendedInference (studio/frontend/src/features/chat/presets/preset-policy.ts),
// falling back to DEFAULT_INFERENCE_PARAMS (studio/frontend/src/features/chat/types/runtime.ts) for a value that
// is not a number. The data comes from unsloth-sampling.generated.json; see web/scripts/gen-unsloth-sampling.py.
import { readFileSync } from "node:fs";

const data = JSON.parse(readFileSync(new URL("./unsloth-sampling.generated.json", import.meta.url), "utf8"));

/** The settings LittleWhale offers, with load_inference_config's fixed fallbacks and the Chat UI's defaults. */
export const SAMPLING_FIELDS = [
  { key: "temperature", label: "Temperature", fallback: 0.7, ui: 0.6, min: 0, max: 2, step: 0.05, integer: false },
  { key: "top_p", label: "Top P", fallback: 0.95, ui: 0.95, min: 0, max: 1, step: 0.01, integer: false },
  { key: "top_k", label: "Top K", fallback: -1, ui: 20, min: -1, max: 100, step: 1, integer: true },
  { key: "min_p", label: "Min P", fallback: 0.01, ui: 0.01, min: 0, max: 1, step: 0.01, integer: false },
  { key: "presence_penalty", label: "Presence penalty", fallback: 0, ui: 0, min: 0, max: 2, step: 0.1, integer: false },
];

/**
 * Unsloth's recommendation for one model id.
 * `source` says where it came from: the model's own YAML file, a family pattern, or Unsloth's default.yaml.
 * @returns {{ values: Record<string, number>, source: { kind: "model", file: string } | { kind: "family", family: string } | { kind: "default" } }}
 */
export function unslothSampling(modelId) {
  const ownFile = ownYaml(modelId);
  const modelInference = ownFile ? data.files[ownFile] ?? {} : {};
  const family = familyOf(modelId);
  const familyParams = family ? data.families[family] : {};

  // load_inference_config's _get_param: a model with its own YAML uses its values first; every model then takes
  // its family's values, then default.yaml's, then the fixed fallback.
  const values = {};
  for (const field of SAMPLING_FIELDS) {
    let value;
    const own = modelInference[field.key];
    if (ownFile && typeof own === "number") value = own;
    else if (field.key in familyParams) value = familyParams[field.key];
    else value = data.default[field.key] ?? field.fallback;
    // The Chat UI keeps a finite number, and uses its own default otherwise.
    values[field.key] = typeof value === "number" && Number.isFinite(value) ? value : field.ui;
  }

  const source = ownFile && Object.keys(modelInference).length ? { kind: "model", file: ownFile } : family ? { kind: "family", family } : { kind: "default" };
  return { values, source };
}

/**
 * The best recommendation among the ids a model goes by at different providers: one from the model's own YAML
 * beats one from a family, which beats the default.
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
