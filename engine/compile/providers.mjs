// The provider routes of a definition, on both sides of the gateway: the routes the gateway forwards to (the real
// provider's address and wire format, without keys), and the `llm-pi-ai` routes the runtime is given, which point
// at the gateway. Pure functions: the installed model catalog is passed in. Ported from web/runtime/dsh-patch.mjs
// (routes, uncatalogued models) and web/public/provider-catalog.js (each kind's address).
import { serviceProviderIds } from "../definition/services.mjs";

/**
 * The address and wire format of each provider kind DeepSeek Harness's pi-ai catalog serves, by kind. `wire`, when a
 * kind gives one, is the pi-ai protocol its own API is called on, over the one its `api` speaks by default (`WIRE`):
 * OpenAI's own API takes function tools beside a reasoning effort only on its Responses route.
 */
export const PROVIDER_KINDS = {
  "ant-ling": { api: "openai", baseURL: "https://api.ant-ling.com/v1" },
  anthropic: { api: "anthropic", baseURL: "https://api.anthropic.com" },
  azure: { api: "azure", baseURL: "" },
  baseten: { api: "openai", baseURL: "https://inference.baseten.co/v1" },
  cerebras: { api: "openai", baseURL: "https://api.cerebras.ai/v1" },
  deepseek: { api: "openai", baseURL: "https://api.deepseek.com" },
  fireworks: { api: "openai", baseURL: "https://api.fireworks.ai/inference/v1" },
  google: { api: "google", baseURL: "https://generativelanguage.googleapis.com/v1beta" },
  groq: { api: "openai", baseURL: "https://api.groq.com/openai/v1" },
  huggingface: { api: "openai", baseURL: "https://router.huggingface.co/v1" },
  "kimi-coding": { api: "openai", baseURL: "https://api.kimi.com/coding/v1" },
  meta: { api: "openai", baseURL: "https://api.meta.ai/v1" },
  minimax: { api: "anthropic", baseURL: "https://api.minimax.io/anthropic" },
  "minimax-cn": { api: "anthropic", baseURL: "https://api.minimaxi.com/anthropic" },
  mistral: { api: "openai", baseURL: "https://api.mistral.ai/v1" },
  moonshotai: { api: "openai", baseURL: "https://api.moonshot.ai/v1" },
  "moonshotai-cn": { api: "openai", baseURL: "https://api.moonshot.cn/v1" },
  nvidia: { api: "openai", baseURL: "https://integrate.api.nvidia.com/v1" },
  openai: { api: "openai", baseURL: "https://api.openai.com/v1", wire: "openai-responses" },
  openrouter: { api: "openai", baseURL: "https://openrouter.ai/api/v1" },
  "qwen-token-plan": { api: "openai", baseURL: "https://token-plan.ap-southeast-1.maas.aliyuncs.com/compatible-mode/v1" },
  "qwen-token-plan-cn": { api: "openai", baseURL: "https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1" },
  radius: { api: "openai", baseURL: "https://radius.pi.dev/v1" },
  together: { api: "openai", baseURL: "https://api.together.ai/v1" },
  "vercel-ai-gateway": { api: "openai", baseURL: "https://ai-gateway.vercel.sh/v1" },
  xai: { api: "openai", baseURL: "https://api.x.ai/v1" },
  xiaomi: { api: "openai", baseURL: "https://api.xiaomimimo.com/v1" },
  zai: { api: "openai", baseURL: "https://api.z.ai/api/coding/paas/v4" },
};

/** The pi-ai wire protocol of each protocol a provider can speak; `other` is taken as OpenAI-compatible. */
export const WIRE = { openai: "openai-completions", anthropic: "anthropic-messages", google: "google-generative-ai", azure: "azure-openai-responses", other: "openai-completions" };

/**
 * The pi-ai protocol a provider is called on: its kind's own `wire`, for a provider that speaks its kind's protocol,
 * else the one its protocol speaks by default. A custom provider, and a kind without a `wire` of its own, such as
 * every OpenAI-compatible service of another company, stay on the default.
 * @param {{ kind: string, api: string }} provider
 * @returns {string}
 */
export function wireOf(provider) {
  const kind = Object.hasOwn(PROVIDER_KINDS, provider.kind) ? PROVIDER_KINDS[provider.kind] : null;
  return kind?.wire && kind.api === provider.api ? kind.wire : WIRE[provider.api];
}

/**
 * The environment variable that holds the key the runtime sends to the gateway. It is not a provider key: the
 * gateway drops it and adds the provider's real key, which never leaves the host. pi-ai refuses to send a request
 * without some key, so every route names this one.
 */
export const GATEWAY_KEY_ENV = "LITTLEWHALE_GATEWAY_KEY";

/** The value of `GATEWAY_KEY_ENV`: a fixed word, since the gateway's URL carries the node's token. */
export const GATEWAY_KEY = "littlewhale-gateway";

/**
 * The address a provider's requests go to: its own base URL, or its kind's.
 * @param {import("../definition/types.mjs").Provider} provider
 * @returns {string}  empty when neither gives one
 */
export function providerAddress(provider) {
  return provider.baseURL || PROVIDER_KINDS[provider.kind]?.baseURL || "";
}

/**
 * The providers the definition's agents use, in the order the definition lists them.
 * @param {import("../definition/types.mjs").Definition} definition
 * @returns {import("../definition/types.mjs").Provider[]}
 */
export function usedProviders(definition) {
  const used = new Set(definition.agents.flatMap((agent) => agent.models.map((model) => model.providerId)));
  return definition.providers.filter((provider) => used.has(provider.id));
}

/**
 * The routes the gateway forwards to, one per provider the agents or the services use, without keys: the host adds each key from
 * the node's secrets. A provider with no address is left out and named in `problems`.
 * @param {import("../definition/types.mjs").Definition} definition
 * @returns {{ routes: { id: string, api: string, baseURL: string }[], problems: string[] }}
 */
export function gatewayRoutes(definition) {
  const routes = [];
  const problems = [];
  // The providers of the definition's services too (definition/services.mjs), which no agent may use for chat.
  const named = new Set([...usedProviders(definition).map((provider) => provider.id), ...serviceProviderIds(definition)]);
  for (const provider of definition.providers.filter((item) => named.has(item.id))) {
    const baseURL = providerAddress(provider);
    if (!baseURL) {
      problems.push(`The provider "${provider.id}" has no base URL, and its kind "${provider.kind}" has none of its own. Give it a baseURL.`);
      continue;
    }
    routes.push({ id: provider.id, api: provider.api, baseURL });
  }
  return { routes, problems };
}

/**
 * The name a provider's route takes in the runtime: its kind, when the kind is a catalog provider and no other
 * provider of the definition has it, so the runtime knows its models; otherwise one of its own.
 * @param {import("../definition/types.mjs").Provider} provider
 * @param {import("../definition/types.mjs").Provider[]} providers  every provider of the definition
 * @param {(kind: string) => Map<string, string> | null} catalog
 * @returns {string}
 */
export function routeName(provider, providers, catalog) {
  const shared = providers.filter((item) => item.kind === provider.kind).length > 1;
  return !shared && catalog(provider.kind) ? provider.kind : `lw-${provider.id}`;
}

/**
 * The reasoning levels a model offers, as DeepSeek Harness's `llm-pi-ai` route declares them on a model profile
 * (`reasoningEfforts`): each level with the value the request sends for it, the level's own name, and not thinking
 * (`none` or `off`) as `off` sending nothing. A model that offers only not thinking does not reason (`false`).
 * Undefined when the definition does not say.
 * @param {string[] | undefined} efforts
 * @returns {false | Record<string, string | null> | undefined}
 */
export function reasoningEfforts(efforts) {
  if (!efforts?.length) return undefined;
  const declared = {};
  for (const level of efforts) {
    if (level === "none" || level === "off") declared.off = null;
    else declared[level] = level;
  }
  return Object.keys(declared).some((level) => level !== "off") ? declared : false;
}

/**
 * A model of an agent as a route lists it, with what the definition says about it. The reasoning levels go only
 * on a model the runtime's catalog does not describe (`described` false): a catalogued model keeps the catalog's.
 */
function modelEntry(model, described = false) {
  const efforts = described ? undefined : reasoningEfforts(model.efforts);
  return {
    id: model.modelId,
    ...(model.name ? { name: model.name } : {}),
    ...(model.contextWindow ? { contextWindow: model.contextWindow } : {}),
    ...(model.maxOutput ? { maxTokens: model.maxOutput } : {}),
    ...(model.input ? { input: [...model.input] } : {}),
    ...(efforts !== undefined ? { reasoningEfforts: efforts } : {}),
  };
}

/**
 * The `llm-pi-ai` routes of the runtime, each pointing at the gateway. A route of a catalog provider serves the
 * catalog, unless an agent uses a model the catalog does not describe: the route then lists every model it serves
 * and names the wire protocol, which a route whose other models speak another protocol cannot do (a note says so).
 * A route of any other provider lists its models and protocol.
 * @param {import("../definition/types.mjs").Definition} definition
 * @param {{ baseURLs: Record<string, string>, catalog: (kind: string) => Map<string, string> | null }} input
 *   `baseURLs`: the gateway's URL for each provider id
 * @returns {{ routes: Record<string, object>, names: Record<string, string>, notes: string[] }}  `names`: provider id → route name
 */
export function runtimeRoutes(definition, { baseURLs, catalog }) {
  const routes = {};
  const names = {};
  const notes = [];
  for (const provider of usedProviders(definition)) {
    const baseURL = baseURLs[provider.id];
    if (!baseURL) continue;
    const name = routeName(provider, definition.providers, catalog);
    names[provider.id] = name;
    const models = [];
    for (const agent of definition.agents) {
      for (const model of agent.models) {
        if (model.providerId === provider.id && !models.some((known) => known.modelId === model.modelId)) models.push(model);
      }
    }
    const route = { displayName: provider.id, baseURL, apiKeyEnv: GATEWAY_KEY_ENV };
    const api = wireOf(provider);
    const known = name === provider.kind ? catalog(provider.kind) : null;
    if (!known) {
      Object.assign(route, { api, models: models.map((model) => modelEntry(model)) });
    } else {
      const missing = models.filter((model) => !known.has(model.modelId));
      const others = models.filter((model) => known.has(model.modelId) && known.get(model.modelId) !== api);
      if (missing.length && others.length) {
        notes.push(`${provider.id}: DeepSeek Harness's catalog does not describe ${missing.map((model) => model.modelId).join(", ")}, and cannot serve it beside ${others.map((model) => model.modelId).join(", ")}, which speak another protocol.`);
      } else if (missing.length) {
        Object.assign(route, { api, models: models.map((model) => modelEntry(model, known.has(model.modelId))) });
      }
    }
    routes[name] = route;
  }
  return { routes, names, notes };
}

/**
 * Where the runtime reaches each service of the definition (runtime/services.mjs): the gateway's URL of its
 * provider, the provider's wire format, the model, and the service's other settings. A service whose provider has
 * no gateway URL is left out.
 * @param {import("../definition/types.mjs").Definition} definition
 * @param {Record<string, string>} baseURLs  the gateway's URL for each provider id
 * @returns {Record<string, { providerId: string, modelId: string, baseURL: string, api: string, settings: Record<string, unknown> }>}
 */
export function serviceRoutes(definition, baseURLs) {
  const out = {};
  for (const [id, service] of Object.entries(definition.services ?? {})) {
    const { providerId, modelId, ...settings } = service;
    const provider = definition.providers.find((item) => item.id === providerId);
    if (!provider || !baseURLs[providerId]) continue;
    out[id] = { providerId, modelId, baseURL: baseURLs[providerId], api: provider.api, settings };
  }
  return out;
}
