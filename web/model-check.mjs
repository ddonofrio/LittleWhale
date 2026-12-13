// Whether a model can run one of LittleWhale's own agents that the user starts from a dialog with a model of their
// choice: the Workflow Creator Wizard (wizard-api.mjs) and Self-Improvement (self-improvement-api.mjs). Each needs a
// model that calls tools and has a context window of at least some size; the provider's listing says, or the model
// is asked. See web/README.md, "Workflow Creator Wizard".
import { checkProvider, probeModel } from "./model-listing.mjs";

/** How long a model's check is remembered, so launching right after checking does not ask the provider again. */
const CHECK_TTL = 10 * 60 * 1000;

/**
 * What keeps a model from running an agent, from what is known of it: its context window and whether it calls tools.
 * `who` names what needs the model in a sentence ("the wizard"); `why` says why it needs tools.
 * @returns {string[]} the problems; empty when it can
 */
export function modelProblems({ contextWindow, tools, reason = null }, { minContext, who, why }) {
  const problems = [];
  const least = minContext.toLocaleString("en");
  if (contextWindow === null || contextWindow === undefined) problems.push(`Its context window is unknown; ${who} needs at least ${least} tokens.`);
  else if (contextWindow < minContext) problems.push(`Its context window is ${contextWindow.toLocaleString("en")} tokens; ${who} needs at least ${least}.`);
  if (tools === false) problems.push(`It does not call tools, and ${why}.${reason ? ` ${reason}` : ""}`);
  else if (tools !== true) problems.push(`Whether it calls tools could not be confirmed.${reason ? ` ${reason}` : ""}`);
  return problems;
}

/**
 * A model checker over the saved providers (with keys): `checkModel(providerId, modelId)` answers
 * `{ok, status?, contextWindow, tools, problems, model}`, asking the provider's listing, and the model itself when
 * the listing does not say. A definite answer is remembered for a while.
 */
export function modelChecker({ readProviders, requirements, probe = probeModel, check = checkProvider }) {
  const checks = new Map(); // `${providerId}\n${modelId}` -> {at, result}

  return async function checkModel(providerId, modelId) {
    const key = `${providerId}\n${modelId}`;
    const known = checks.get(key);
    if (known && Date.now() - known.at < CHECK_TTL) return known.result;
    const provider = (await readProviders()).find((item) => item.id === providerId);
    if (!provider) return { ok: false, status: 404, problems: ["No such provider."] };
    const listing = await check(provider);
    if (!listing.online) return { ok: false, status: 409, problems: ["The provider is not online."] };
    const model = listing.models?.find((item) => item.id === modelId);
    if (!model) return { ok: false, status: 404, problems: ["The provider does not list this model."] };
    let contextWindow = model.contextWindow;
    let tools = model.tools ?? null;
    let reason = null;
    if (tools === null || contextWindow === null) {
      const probed = await probe(provider, modelId);
      contextWindow ??= probed.contextWindow;
      tools ??= probed.tools;
      reason = probed.reason;
    }
    const problems = modelProblems({ contextWindow, tools, reason }, requirements);
    const result = { ok: !problems.length, contextWindow, tools, problems, model: { providerId, modelId, name: model.name, vendor: model.vendor, providerName: provider.name, effort: null } };
    // Only a definite answer is remembered; a provider that did not answer is asked again.
    if (tools !== null) checks.set(key, { at: Date.now(), result });
    return result;
  };
}

/** A `{providerId, modelId}` body as both dialogs send it. */
export const isModelChoice = (body) => typeof body?.providerId === "string" && body.providerId.length <= 100 && typeof body?.modelId === "string" && body.modelId.length <= 400;
