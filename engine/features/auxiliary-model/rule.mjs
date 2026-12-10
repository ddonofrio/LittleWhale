// The auxiliary-model rule: which model auxiliary requests (titles, summaries) go to, as a plain function of the
// option and the definition's models. plugin.mjs provides it as a service.
//
// The family priority is ported from Kilo Code, packages/opencode/src/provider/provider.ts
// (smallModelFamilyPriority, getSmallModel), commit 7c44bcc13dec1b7e04470da33e66284eaa30c6f9, MIT. Kilo reads each
// model's family from its catalog; here it is read from the model id's words.

/** Kilo Code's small-model families, most preferred first, with the words of a model id that name each. */
export const SMALL_MODEL_FAMILIES = [
  { family: "gemini-flash", words: ["gemini", "flash"] },
  { family: "gpt-nano", words: ["gpt", "nano"] },
  { family: "claude-haiku", words: ["claude", "haiku"] },
];

/**
 * The small model Kilo Code would pick among the definition's models: the first family with a model, the
 * greatest id within it; null when no model belongs to a family.
 * @param {{ providerId: string, modelId: string }[]} models
 * @returns {{ providerId: string, modelId: string } | null}
 */
export function smallModel(models) {
  for (const { words } of SMALL_MODEL_FAMILIES) {
    const candidates = models.filter((model) => words.every((word) => model.modelId.toLowerCase().includes(word)));
    if (candidates.length) return [...candidates].sort((a, b) => (a.modelId < b.modelId ? 1 : a.modelId > b.modelId ? -1 : 0))[0];
  }
  return null;
}

/**
 * The model auxiliary requests go to, from the option: "" for the calling agent's own model (null here), "auto"
 * for Kilo Code's small-model pick, or "providerId/modelId".
 * @param {string} option
 * @param {import("../../definition/types.mjs").Definition} definition
 * @param {Record<string, string>} routes  provider id → runtime route
 * @returns {{ provider: string, model: string } | null}
 */
export function auxiliaryRoute(option, definition, routes) {
  const value = String(option ?? "").trim();
  if (!value) return null;
  if (value === "auto") {
    const models = definition.agents.flatMap((agent) => agent.models).filter((model) => routes[model.providerId]);
    const picked = smallModel(models);
    return picked ? { provider: routes[picked.providerId], model: picked.modelId } : null;
  }
  const slash = value.indexOf("/");
  const providerId = slash > 0 ? value.slice(0, slash) : "";
  const modelId = slash > 0 ? value.slice(slash + 1) : "";
  if (!providerId || !modelId) throw new Error(`The auxiliary model "${value}" is not "auto" or a provider id and a model id joined by "/".`);
  if (!routes[providerId]) throw new Error(`The auxiliary model names the provider "${providerId}", which the definition does not have.`);
  return { provider: routes[providerId], model: modelId };
}
