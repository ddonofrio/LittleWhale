// A model's declared window and output limit, as the reply's cap needs them: the definition's values first, then
// the model runtime's catalog. A model on a route with no catalog (LittleWhale's own `lw-<provider>` routes) whose
// definition gives no value gets a default from DeepSeek Harness, which is no declaration: it is unknown here.
// Thin glue over `ctx.llm.resolveModelInfo`; output-token-cap and output-cut-recovery both read it.

/**
 * @param {{ resolveModelInfo(provider: string, model: string, signal?: AbortSignal): Promise<{ defaultMaxTokens?: number, context?: { contextWindow?: number } }> }} llm
 * @param {Record<string, { contextWindow: number | null, maxOutput: number | null, catalog: boolean }>} models  feature.mjs `declaredModels`
 * @param {{ provider: string, model: string, signal?: AbortSignal }} request
 * @returns {Promise<{ modelLimit: number | null, window: number | null, catalog: boolean }>}  `catalog`: whether a catalog describes the model's provider
 */
export async function modelLimits(llm, models, { provider, model, signal }) {
  const declared = models[`${provider}\n${model}`] ?? null;
  const catalog = !declared || declared.catalog;
  let info = {};
  if (catalog) {
    try {
      info = (await llm.resolveModelInfo(provider, model, signal)) ?? {};
    } catch {
      info = {};
    }
  }
  return {
    catalog,
    modelLimit: declared?.maxOutput ?? (catalog ? (info.defaultMaxTokens ?? null) : null),
    window: declared?.contextWindow ?? (catalog ? (info.context?.contextWindow ?? null) : null),
  };
}
