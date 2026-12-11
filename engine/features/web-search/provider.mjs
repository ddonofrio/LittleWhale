// The web-search feature's search provider: a Cordis plugin, which the web family mounts in an agent's web group,
// that registers the engine's own search backend (backend.mjs) with DeepSeek Harness's web service
// (`ctx.web.registerSearchProvider`), so the platform's `web_search` tool searches without an account. The agent's
// website policy and the backend's settings are its configuration; DeepSeek Harness's tool renders the sources.
// The network-egress feature states the policy in the system prompt.
import { searchWeb } from "./backend.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-web-search";

/** DeepSeek Harness's web service. */
export const inject = ["web"];

/** The provider's id, which the web service's `searchProvider` names. */
export const PROVIDER_ID = "littlewhale";

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {{ settings: import("./backend.mjs").SearchSettings, policy: { allowed: string[], blocked: string[] }, maxResults: number }} config
 */
export function apply(ctx, config) {
  ctx.effect(() => ctx.web.registerSearchProvider({
    id: PROVIDER_ID,
    title: "LittleWhale",
    description: { en: "Searches a public results page, the encyclopedia, or your own search server; needs no account." },
    available: () => true,
    async search(request, signal) {
      const found = await searchWeb({ query: request.query, settings: config.settings, policy: config.policy, maxResults: Math.min(request.maxResults ?? config.maxResults, config.maxResults), signal });
      return {
        ...(found.content ? { content: found.content } : {}),
        sources: found.sources.map((source) => ({ url: source.url, title: source.title, ...(source.snippet ? { snippet: source.snippet } : {}) })),
        truncated: false,
      };
    },
  }), "littlewhale-web-search.provider");
}
