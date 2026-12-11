// The engine's own web search, as plain functions: reading a search engine's public results page (DuckDuckGo's HTML
// page, its redirect links unwrapped and its ads left out), the encyclopedia's search API (Wikipedia's), and a
// search server the user runs (SearXNG's JSON API); which results a website policy lets through; the sources the
// `web_search` tool renders, at most five; and the texts the model reads when a search finds nothing or fails.
// backend.mjs does the HTTP; provider.mjs registers it with DeepSeek Harness's web service.
//
// Ported from Unsloth Studio (AGPL-3.0, commit 2453070): studio/backend/core/inference/tools.py (`_web_search`,
// `_wikipedia_search`, `_usable_search_results`, `_search_failure_message`, `EMPTY_SEARCH_RESULTS`,
// `_POLICY_OVERFETCH`, `_SEARCH_CONNECT_TIMEOUT`, the Wikipedia-only notice). Studio reads the results pages through
// the `ddgs` library; this module reads DuckDuckGo's page itself.
import { urlRefusal } from "../network-egress/rule.mjs";

/** The search backends: a public results page, the encyclopedia alone, or the user's own search server. */
export const BACKENDS = ["duckduckgo", "wikipedia", "searxng"];

/** DuckDuckGo's results page without scripts, which the default backend reads. */
export const DEFAULT_SEARCH_PAGE_URL = "https://html.duckduckgo.com/html/";

/** Wikipedia's search API, the fallback when the results page finds nothing (`_wikipedia_search`). */
export const DEFAULT_ENCYCLOPEDIA_URL = "https://en.wikipedia.org/w/api.php";

/** Results a search returns (`_web_search`'s `max_results=5`). */
export const MAX_RESULTS = 5;

/** Under a website policy, results asked for per result kept, since blocked ones are dropped (`_POLICY_OVERFETCH`). */
export const POLICY_OVERFETCH = 4;

/** Seconds a backend may take to answer before it is given up for the next one (`_SEARCH_CONNECT_TIMEOUT`). */
export const CONNECT_TIMEOUT_SECONDS = 10;

/** Seconds the encyclopedia fallback may take at most (`_web_search`: `min(remaining, 5.0)`). */
export const FALLBACK_TIMEOUT_SECONDS = 5;

/** The most bytes of a results page or an API answer read (`_wikipedia_search`'s `raw_bytes_max`). */
export const MAX_RESPONSE_BYTES = 1024 * 1024;

/** A search that produced nothing usable; not an error (`EMPTY_SEARCH_RESULTS`). */
export const NO_RESULTS_TEXT = "No results found.";

/** A search whose results the website policy all refused (`EMPTY_SEARCH_RESULTS[1]`). */
export const NO_ALLOWED_RESULTS_TEXT = "No results found within the website access limits.";

/** Put before results that came from the encyclopedia fallback (`_web_search`). */
export const ENCYCLOPEDIA_ONLY_TEXT = "General web search was unavailable or returned no usable results. These are Wikipedia-only encyclopedia results, not current web coverage.";

/**
 * The failure a model reads when the search engines refused automated requests. Unsloth Studio's words
 * (`_search_failure_message`), with `web_fetch` named where Studio's own tool takes a `url`.
 */
export const RATE_LIMITED_TEXT = "Search failed: the search engines are rate limiting this machine. Wait a minute before searching again, or read a known page directly with web_fetch.";

/**
 * The failure a model reads when no backend answered in time. Unsloth Studio's words, without its advice to restart
 * Studio behind a proxy.
 * @param {number} seconds
 * @returns {string}
 */
export function unreachableText(seconds) {
  return `Search failed: the search engines could not be reached within ${seconds}s, so they may be blocked on this network. Read a known page directly with web_fetch.`;
}

/**
 * The failure a model reads for any other error (`_search_failure_message`'s last case).
 * @param {string} reason
 * @returns {string}
 */
export function failedText(reason) {
  return `Search failed: ${reason}`;
}

/** The failure a model reads when the query held only private or credential-like data, which is not sent. */
export const PRIVATE_QUERY_TEXT = "Search failed: the query contained only private or credential-like data, so it was not sent. Search again with public terms only.";

/** A search failure whose message is the sentence the model reads. */
export class SearchFailure extends Error {
  /**
   * @param {string} message
   * @param {string} code  `RATE_LIMITED`, `UNREACHABLE`, `PRIVATE_QUERY`, or `FAILED`
   */
  constructor(message, code) {
    super(message);
    this.name = "SearchFailure";
    this.code = code;
  }
}

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", "#39": "'", "#x27": "'", "#x2F": "/", "#47": "/" };

/**
 * A text with HTML entities decoded.
 * @param {string} text
 * @returns {string}
 */
export function decodeEntities(text) {
  return String(text).replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+[0-9]*);/gi, (whole, name) => {
    if (name[0] === "#") {
      const code = name[1] === "x" || name[1] === "X" ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : whole;
    }
    return ENTITIES[name] ?? ENTITIES[name.toLowerCase()] ?? whole;
  });
}

/**
 * Markup as plain text: tags dropped, entities decoded, whitespace collapsed.
 * @param {string} html
 * @returns {string}
 */
export function plainText(html) {
  return decodeEntities(String(html ?? "").replace(/<[^>]*>/g, "")).replace(/\s+/g, " ").trim();
}

/**
 * The address a results page links to: DuckDuckGo's redirect (`/l/?uddg=<address>`) unwrapped, a link relative to the
 * page made absolute, or null for an address that is not http(s) or that stays on DuckDuckGo (an ad's `y.js`).
 * @param {string} href  as written in the page
 * @param {string} pageURL
 * @returns {string | null}
 */
export function unwrapLink(href, pageURL) {
  let url;
  try {
    url = new URL(decodeEntities(href).trim(), pageURL);
  } catch {
    return null;
  }
  const target = url.searchParams.get("uddg");
  if (target) {
    try {
      url = new URL(target);
    } catch {
      return null;
    }
  }
  if (!["http:", "https:"].includes(url.protocol)) return null;
  const host = url.hostname.toLowerCase();
  if (host === "duckduckgo.com" || host.endsWith(".duckduckgo.com")) return null;
  return url.href;
}

/** The value of one attribute in a tag's attribute text. */
function attribute(attributes, name) {
  const match = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i").exec(attributes);
  return match ? (match[1] ?? match[2] ?? match[3] ?? "") : null;
}

const ANCHOR = /<a\b([^>]*)>([\s\S]*?)<\/a\s*>/gi;
const SNIPPET = /<(a|div|td|span)\b([^>]*\bclass\s*=\s*["'][^"']*\bresult__snippet\b[^"']*["'][^>]*)>([\s\S]*?)<\/\1\s*>/i;

/**
 * The results of a DuckDuckGo HTML results page, in order: each result link's address (its redirect unwrapped),
 * title, and snippet. Ads and links that stay on the engine are left out.
 * @param {string} html
 * @param {string} pageURL  the page's address, for relative links
 * @returns {{ href: string, title: string, body: string }[]}
 */
export function parseResultsPage(html, pageURL) {
  const anchors = [];
  for (const match of String(html).matchAll(ANCHOR)) {
    const classes = attribute(match[1], "class") ?? "";
    if (!/\bresult__a\b/.test(classes)) continue;
    anchors.push({ index: match.index, end: match.index + match[0].length, href: attribute(match[1], "href") ?? "", title: match[2] });
  }
  const results = [];
  const seen = new Set();
  anchors.forEach((anchor, at) => {
    const href = unwrapLink(anchor.href, pageURL);
    if (!href || seen.has(href)) return;
    const stretch = String(html).slice(anchor.end, anchors[at + 1]?.index ?? undefined);
    const snippet = SNIPPET.exec(stretch);
    seen.add(href);
    results.push({ href, title: plainText(anchor.title), body: snippet ? plainText(snippet[3]) : "" });
  });
  return results;
}

/**
 * Whether a results page is the engine's refusal of automated requests rather than a page of results: DuckDuckGo
 * answers bots with a challenge ("anomaly") page.
 * @param {number} status
 * @param {string} html
 * @returns {boolean}
 */
export function isRefusalPage(status, html) {
  if (status === 403 || status === 429) return true;
  return /anomaly-modal|anomaly\.js|bots use DuckDuckGo|challenge-form/i.test(String(html));
}

/**
 * The parameters of an encyclopedia search (`_wikipedia_search`).
 * @param {string} query
 * @param {number} maxResults
 * @returns {URLSearchParams}
 */
export function encyclopediaParams(query, maxResults) {
  return new URLSearchParams({ action: "query", list: "search", srsearch: query, format: "json", srlimit: String(Math.min(maxResults, 50)), srnamespace: "0" });
}

/**
 * The article address of an encyclopedia result: `<site>/wiki/<Title_With_Underscores>`, the site taken from the API's
 * address (`https://en.wikipedia.org/w/api.php` → `https://en.wikipedia.org/wiki/`).
 * @param {string} apiURL
 * @param {string} title
 * @returns {string}
 */
export function articleURL(apiURL, title) {
  return new URL(`../wiki/${encodeURIComponent(title.replace(/ /g, "_"))}`, apiURL).href;
}

/**
 * The results of an encyclopedia search answer (`_wikipedia_search`).
 * @param {unknown} payload  the API's JSON answer
 * @param {string} apiURL
 * @returns {{ href: string, title: string, body: string }[]}
 * @throws {Error} when the API answered with an error
 */
export function parseEncyclopedia(payload, apiURL) {
  if (!payload || typeof payload !== "object") throw new Error("Wikipedia search API returned an error");
  if ("error" in payload) throw new Error("Wikipedia search API returned an error");
  const items = Array.isArray(payload.query?.search) ? payload.query.search : [];
  return items
    .filter((item) => item && typeof item === "object" && typeof item.title === "string" && item.title.trim())
    .map((item) => ({ href: articleURL(apiURL, item.title), title: item.title, body: plainText(item.snippet ?? "") }));
}

/**
 * The address of a SearXNG server's JSON search for a query.
 * @param {string} serverURL  the server's address, such as `http://localhost:8888`
 * @param {string} query
 * @returns {string}
 */
export function searchServerAddress(serverURL, query) {
  const base = String(serverURL).endsWith("/") ? String(serverURL) : `${serverURL}/`;
  const url = new URL("search", base);
  url.searchParams.set("q", query);
  url.searchParams.set("format", "json");
  return url.href;
}

/**
 * The results of a SearXNG JSON answer.
 * @param {unknown} payload
 * @returns {{ href: string, title: string, body: string }[]}
 * @throws {Error} when the answer is not SearXNG's JSON
 */
export function parseSearchServer(payload) {
  if (!payload || typeof payload !== "object" || !Array.isArray(payload.results)) {
    throw new Error("the search server did not answer with JSON results; turn on its json format (search.formats in its settings)");
  }
  return payload.results
    .filter((item) => item && typeof item === "object" && typeof item.url === "string")
    .map((item) => ({ href: item.url, title: plainText(item.title ?? ""), body: plainText(item.content ?? "") }));
}

/**
 * The results a website policy lets through (`_usable_search_results`): each address is checked as a fetch of it
 * would be (network-egress `urlRefusal`).
 * @param {{ href: string }[]} results
 * @param {{ allowed: string[], blocked: string[] }} policy
 * @returns {{ href: string, title: string, body: string }[]}
 */
export function usableResults(results, policy) {
  return results.filter((result) => typeof result?.href === "string" && urlRefusal(result.href.trim(), policy) === null);
}

/**
 * The sources a search returns: at most `maxResults`, each address once, title and snippet on one line each.
 * @param {{ href: string, title: string, body: string }[]} results
 * @param {number} maxResults
 * @returns {{ url: string, title: string, snippet: string }[]}
 */
export function sourcesOf(results, maxResults) {
  const sources = [];
  const seen = new Set();
  for (const result of results) {
    if (sources.length >= maxResults) break;
    const url = String(result.href).trim();
    if (!url || seen.has(url)) continue;
    seen.add(url);
    const title = String(result.title || url).replace(/\s+/g, " ").trim();
    const snippet = String(result.body || "").replace(/\s+/g, " ").trim();
    sources.push({ url, title, ...(snippet ? { snippet } : {}) });
  }
  return sources;
}

/**
 * Whether a policy restricts the web at all, which makes a search ask for more results (`_web_search`'s `restricted`).
 * @param {{ allowed: string[], blocked: string[] }} policy
 * @returns {boolean}
 */
export function restricts(policy) {
  return Boolean(policy?.allowed?.length || policy?.blocked?.length);
}
