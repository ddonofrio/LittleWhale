// What the model settings window (model-settings.js) shows of how a model reasons, as plain functions. LittleWhale
// knows it from its tables (web/reasoning-effort.mjs), which lag behind new models; the user may declare it instead:
// the model takes an effort (Off, Low, Medium, High), or it does not reason. A declaration replaces the tables
// everywhere the model is used.
import { effortChoices, hasLevels } from "./reasoning-effort.js";

/** The choices of the Reasoning setting: "" leaves it to what LittleWhale knows of the model. */
export const REASONING_CHOICES = [
  { value: "", label: "As LittleWhale knows it" },
  { value: "effort", label: "Takes an effort: Off, Low, Medium, High" },
  { value: "none", label: "Does not reason" },
];

/** What one provider's offer of the model says of its reasoning, in a few words. */
function describe(caps, modelId) {
  if (!caps?.supportsReasoning) return "no reasoning known";
  if (hasLevels(caps)) return effortChoices(caps, modelId).map((choice) => choice.label).join(", ");
  return caps.supportsOff && !caps.alwaysOn ? "thinking on or off" : "always on";
}

/**
 * The words beside the setting: what LittleWhale knows of the model's reasoning, once when every provider that
 * serves it says the same, else at each provider.
 * @param {{ providerName: string, modelId: string, effort: object | null }[]} known  each provider's offer
 * @returns {string}
 */
export function knownText(known) {
  const said = known.map((offer) => ({ at: offer.providerName, text: describe(offer.effort, offer.modelId) }));
  const texts = [...new Set(said.map((item) => item.text))];
  if (texts.length === 1) return texts[0] === "no reasoning known" ? "No reasoning known" : `Known: ${texts[0]}`;
  return `Known: ${said.map((item) => `${item.text} at ${item.at}`).join("; ")}`;
}
