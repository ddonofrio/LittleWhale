// The sampling rule: the settings a model request is sent with, as a plain function. Highest first: the harness's
// own setting for a field, the agent model's settings in the definition, the family table the options name, and
// otherwise nothing, so the provider keeps its own. plugin.mjs applies it.
import { kiloSampling, unslothSampling } from "./families.mjs";

/** The settings, their option ids, and how an option's integer becomes the value sent: hundredths, or as is. */
export const SAMPLING_OPTIONS = [
  { key: "temperature", option: "temperature", scale: 100 },
  { key: "topP", option: "topP", scale: 100 },
  { key: "topK", option: "topK", scale: 1 },
  { key: "minP", option: "minP", scale: 100 },
  { key: "presencePenalty", option: "presencePenalty", scale: 100 },
  { key: "frequencyPenalty", option: "frequencyPenalty", scale: 100 },
  { key: "repetitionPenalty", option: "repetitionPenalty", scale: 100 },
];

/** The definition's sampling keys that are sent with a request (`maxTokens` is the output cap's, not sampling). */
export const SAMPLING_KEYS = SAMPLING_OPTIONS.map((field) => field.key);

/**
 * The family table's settings for a model.
 * @param {"none" | "kilo-families" | "unsloth-families"} table
 * @param {string} modelId
 * @param {boolean | null} thinking
 * @returns {Record<string, number>}
 */
export function familySampling(table, modelId, thinking) {
  if (table === "kilo-families") return kiloSampling(modelId);
  if (table === "unsloth-families") return unslothSampling(modelId, thinking);
  return {};
}

/**
 * The harness's own settings from the options, in the values sent: an option of null sets nothing.
 * @param {Record<string, number | null>} options
 * @returns {Record<string, number>}
 */
export function optionSampling(options) {
  const out = {};
  for (const field of SAMPLING_OPTIONS) {
    const value = options[field.option];
    if (value !== null && value !== undefined) out[field.key] = value / field.scale;
  }
  return out;
}

/**
 * The settings sent with one request, and where each came from.
 * @param {object} input
 * @param {Record<string, number | null>} input.options  the feature's options
 * @param {Record<string, number>} [input.model]  the agent model's settings in the definition
 * @param {string} input.modelId
 * @param {boolean | null} input.thinking
 * @returns {{ sampling: Record<string, number>, sources: Record<string, "harness" | "agent" | "family"> }}
 */
export function resolveSampling({ options, model = {}, modelId, thinking }) {
  const layers = [
    ["family", familySampling(options.samplingDefaults, modelId, thinking)],
    ["agent", Object.fromEntries(Object.entries(model).filter(([key, value]) => SAMPLING_KEYS.includes(key) && typeof value === "number"))],
    ["harness", optionSampling(options)],
  ];
  const sampling = {};
  const sources = {};
  for (const [source, values] of layers) {
    for (const [key, value] of Object.entries(values)) {
      sampling[key] = value;
      sources[key] = source;
    }
  }
  return { sampling, sources };
}
