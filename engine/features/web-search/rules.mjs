// The web-search feature's options as the web and research families read them, as plain functions: where the
// engine's search reads (the backend and its addresses) for one agent, why a search cannot run, and the agent's
// website policy and network, which the network-egress feature's options give. The families call them at compile
// time; nothing here runs in the runtime.
import { normalizeList } from "../network-egress/rule.mjs";
import { BACKENDS } from "./search.mjs";

/** The feature's id, under which a definition holds its options. */
export const FEATURE_ID = "web-search";

/** The values the families use when the feature is not mounted: the `littlewhale` preset's. */
export const DEFAULTS = { searchBackend: "duckduckgo", searchServerURL: "", searchPageURL: "", encyclopediaURL: "" };

/**
 * Where an agent's searches read: the harness's options, with the agent's own over them.
 * @param {import("../../definition/types.mjs").Definition} definition
 * @param {{ id: string }} agent
 * @param {Record<string, Record<string, unknown>>} options  every feature's options
 * @returns {import("./backend.mjs").SearchSettings}
 */
export function searchSettings(definition, agent, options) {
  const own = { ...DEFAULTS, ...options?.[FEATURE_ID], ...definition?.agentOptions?.[agent?.id]?.[FEATURE_ID] };
  return {
    backend: BACKENDS.includes(own.searchBackend) ? own.searchBackend : DEFAULTS.searchBackend,
    searchPageURL: String(own.searchPageURL ?? "").trim(),
    encyclopediaURL: String(own.encyclopediaURL ?? "").trim(),
    searchServerURL: String(own.searchServerURL ?? "").trim(),
  };
}

/**
 * Why the engine's search cannot run under these settings, as the end of a sentence "… is not offered to X: ", or
 * null.
 * @param {import("./backend.mjs").SearchSettings} settings
 * @returns {string | null}
 */
export function searchRefusal(settings) {
  if (settings.backend !== "searxng") return null;
  if (!settings.searchServerURL) return "the search backend is your own search server, and searchServerURL names none";
  try {
    const url = new URL(settings.searchServerURL);
    if (!["http:", "https:"].includes(url.protocol)) throw new Error("scheme");
  } catch {
    return `searchServerURL ${JSON.stringify(settings.searchServerURL)} is not an http or https address`;
  }
  return null;
}

/**
 * An agent's website policy and network, from the network-egress feature's options when it is mounted; an open
 * web when it is not.
 * @param {import("../../definition/types.mjs").Definition} definition
 * @param {{ id: string }} agent
 * @param {Record<string, Record<string, unknown>>} options
 * @returns {{ policy: { allowed: string[], blocked: string[] }, network: string }}
 */
export function webPolicy(definition, agent, options) {
  if (!options?.["network-egress"]) return { policy: { allowed: [], blocked: [] }, network: "allow" };
  const own = { ...options["network-egress"], ...definition?.agentOptions?.[agent?.id]?.["network-egress"] };
  return { policy: { allowed: normalizeList(own.websiteAllowedDomains ?? []), blocked: normalizeList(own.websiteBlockedDomains ?? []) }, network: own.shellNetwork ?? "allow" };
}

/** The end of the note for a web tool of an agent whose network is denied. */
export const NETWORK_DENIED = "its network is denied (network-egress shellNetwork is deny)";
