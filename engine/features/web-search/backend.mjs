// The engine's search backend: one search as the `web_search` tool and a research run make it. It scopes the
// query to the website policy's allowed domains, asks the chosen backend (DuckDuckGo's results page, Wikipedia's
// API, or the user's SearXNG server) over HTTP, keeps the results the policy allows, and falls back to the
// encyclopedia when the backend finds nothing or fails. It cleans the query of credentials and personal data
// first. The parsing and the texts are search.mjs; this file only does the requests.
//
// Ported from Unsloth Studio (AGPL-3.0, commit 2453070): studio/backend/core/inference/tools.py (`_web_search`'s
// order: scope, ask, keep what the policy allows, fall back to Wikipedia within 5 seconds, raise the backend's
// error only when nothing came back, and say when the policy refused every result).
import { scopeSearchQuery, urlRefusal } from "../network-egress/rule.mjs";
import { sanitizePublicQuery } from "./query.mjs";
import {
  CONNECT_TIMEOUT_SECONDS, DEFAULT_ENCYCLOPEDIA_URL, DEFAULT_SEARCH_PAGE_URL, ENCYCLOPEDIA_ONLY_TEXT, FALLBACK_TIMEOUT_SECONDS, failedText, MAX_RESPONSE_BYTES, MAX_RESULTS,
  NO_ALLOWED_RESULTS_TEXT, parseEncyclopedia, parseResultsPage, parseSearchServer, POLICY_OVERFETCH, PRIVATE_QUERY_TEXT, RATE_LIMITED_TEXT, restricts, SearchFailure,
  searchServerAddress, sourcesOf, unreachableText, encyclopediaParams, usableResults, isRefusalPage,
} from "./search.mjs";

/** A desktop browser's User-Agent, which the results page expects (Studio sends a random desktop Chrome one). */
export const PAGE_USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36";

/** The User-Agent of API requests, which Wikipedia asks to name the client. */
export const API_USER_AGENT = "LittleWhale/1.0 (agent harness web search)";

/**
 * Where the backend reads, as the deep-research-mode feature's options give it.
 * @typedef {object} SearchSettings
 * @property {"duckduckgo" | "wikipedia" | "searxng"} backend
 * @property {string} searchPageURL  empty for DuckDuckGo's
 * @property {string} encyclopediaURL  empty for Wikipedia's
 * @property {string} searchServerURL  the SearXNG server, for `searxng`
 */

/**
 * A response's body as text, at most MAX_RESPONSE_BYTES.
 * @param {Response} response
 * @returns {Promise<string>}
 */
async function bodyText(response) {
  if (!response.body) return "";
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    size += value.byteLength;
    if (size >= MAX_RESPONSE_BYTES) {
      await reader.cancel().catch(() => {});
      break;
    }
  }
  return Buffer.concat(chunks.map((chunk) => Buffer.from(chunk))).subarray(0, MAX_RESPONSE_BYTES).toString("utf8");
}

/**
 * One HTTP request whose answer must start within `seconds` (Studio's connect cap per engine); the body is then read
 * under the caller's signal alone.
 * @param {typeof fetch} fetchImpl
 * @param {string} url
 * @param {RequestInit} init
 * @param {{ seconds: number, signal?: AbortSignal }} limits
 * @returns {Promise<{ status: number, text: string }>}
 */
async function request(fetchImpl, url, init, { seconds, signal }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new SearchFailure(unreachableText(seconds), "UNREACHABLE")), seconds * 1000);
  const onAbort = () => controller.abort(signal.reason);
  signal?.addEventListener("abort", onAbort, { once: true });
  try {
    const response = await fetchImpl(url, { ...init, signal: controller.signal, redirect: "follow" });
    clearTimeout(timer);
    return { status: response.status, text: await bodyText(response) };
  } catch (error) {
    if (signal?.aborted) throw signal.reason ?? error;
    if (controller.signal.aborted && controller.signal.reason instanceof SearchFailure) throw controller.signal.reason;
    throw new SearchFailure(failedText(error?.cause?.code ? `${error.cause.code} reaching ${new URL(url).host}` : (error?.message ?? String(error))), "FAILED");
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onAbort);
  }
}

/** The results of DuckDuckGo's page for a query. */
async function resultsPage(fetchImpl, pageURL, query, signal) {
  const body = new URLSearchParams({ q: query, b: "", kl: "wt-wt" });
  const { status, text } = await request(fetchImpl, pageURL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", "user-agent": PAGE_USER_AGENT, accept: "text/html" },
    body: body.toString(),
  }, { seconds: CONNECT_TIMEOUT_SECONDS, signal });
  const results = status < 400 || status === 404 ? parseResultsPage(text, pageURL) : [];
  if (!results.length && isRefusalPage(status, text)) throw new SearchFailure(RATE_LIMITED_TEXT, "RATE_LIMITED");
  if (status >= 400 && status !== 404) throw new SearchFailure(failedText(`the search page answered HTTP ${status}`), "FAILED");
  return results;
}

/** The results of the encyclopedia's API for a query. */
async function encyclopedia(fetchImpl, apiURL, query, wanted, { seconds, signal }) {
  const url = `${apiURL}?${encyclopediaParams(query, wanted)}`;
  const { status, text } = await request(fetchImpl, url, { headers: { "user-agent": API_USER_AGENT, accept: "application/json" } }, { seconds, signal });
  if (status >= 400) throw new SearchFailure(failedText(`the encyclopedia answered HTTP ${status}`), "FAILED");
  let payload;
  try {
    payload = JSON.parse(text);
  } catch {
    throw new SearchFailure(failedText("the encyclopedia did not answer with JSON"), "FAILED");
  }
  return parseEncyclopedia(payload, apiURL);
}

/** The results of a SearXNG server for a query. */
async function searchServer(fetchImpl, serverURL, query, signal) {
  const { status, text } = await request(fetchImpl, searchServerAddress(serverURL, query), { headers: { "user-agent": API_USER_AGENT, accept: "application/json" } }, { seconds: CONNECT_TIMEOUT_SECONDS, signal });
  if (status === 429) throw new SearchFailure(RATE_LIMITED_TEXT, "RATE_LIMITED");
  if (status >= 400) throw new SearchFailure(failedText(`the search server answered HTTP ${status}${status === 403 ? "; turn on its json format (search.formats in its settings)" : ""}`), "FAILED");
  let payload;
  try {
    payload = JSON.parse(text);
  } catch {
    payload = null;
  }
  try {
    return parseSearchServer(payload);
  } catch (error) {
    throw new SearchFailure(failedText(error.message), "FAILED");
  }
}

/**
 * Search the web once.
 * @param {object} input
 * @param {string} input.query
 * @param {SearchSettings} input.settings
 * @param {{ allowed: string[], blocked: string[] }} [input.policy]  the agent's website policy
 * @param {number} [input.maxResults]
 * @param {AbortSignal} [input.signal]
 * @param {typeof fetch} [input.fetch]  the HTTP client; the global one by default
 * @returns {Promise<{ content?: string, sources: { url: string, title: string, snippet?: string }[], fallback: boolean, query: string }>}
 *   `query` is the query as sent, cleaned and scoped
 * @throws {SearchFailure} a sentence the model reads
 */
export async function searchWeb({ query, settings, policy = { allowed: [], blocked: [] }, maxResults = MAX_RESULTS, signal, fetch: fetchImpl = globalThis.fetch }) {
  let clean;
  try {
    clean = sanitizePublicQuery(query);
  } catch {
    throw new SearchFailure(PRIVATE_QUERY_TEXT, "PRIVATE_QUERY");
  }
  const scoped = scopeSearchQuery(clean, policy.allowed);
  const restricted = restricts(policy);
  const wanted = restricted ? maxResults * POLICY_OVERFETCH : maxResults;
  const apiURL = settings.encyclopediaURL || DEFAULT_ENCYCLOPEDIA_URL;
  let results = [];
  let lastError = null;
  let rejected = false;
  let fallback = false;
  const keep = (candidates) => {
    const found = usableResults(candidates.slice(0, wanted), policy);
    rejected ||= Boolean(candidates.length && !found.length);
    results = found;
  };
  try {
    if (settings.backend === "wikipedia") keep(await encyclopedia(fetchImpl, apiURL, clean, wanted, { seconds: CONNECT_TIMEOUT_SECONDS, signal }));
    else if (settings.backend === "searxng") keep(await searchServer(fetchImpl, settings.searchServerURL, scoped, signal));
    else keep(await resultsPage(fetchImpl, settings.searchPageURL || DEFAULT_SEARCH_PAGE_URL, scoped, signal));
  } catch (error) {
    if (signal?.aborted) throw error;
    lastError = error;
  }
  if (!results.length && settings.backend !== "wikipedia" && urlRefusal(apiURL, policy) === null) {
    try {
      const found = usableResults(await encyclopedia(fetchImpl, apiURL, clean, wanted, { seconds: FALLBACK_TIMEOUT_SECONDS, signal }), policy);
      fallback = found.length > 0;
      results = found;
    } catch (error) {
      if (signal?.aborted) throw error;
      // The encyclopedia is a fallback: its failure leaves the backend's to report.
    }
  }
  // Results the policy refused take precedence over the backend's error (`_web_search`).
  if (!results.length && lastError && !rejected) throw lastError instanceof SearchFailure ? lastError : new SearchFailure(failedText(lastError?.message ?? String(lastError)), "FAILED");
  const sources = sourcesOf(results, maxResults);
  if (!sources.length) return { ...(rejected && restricted ? { content: NO_ALLOWED_RESULTS_TEXT } : {}), sources, fallback: false, query: scoped };
  return { ...(fallback ? { content: ENCYCLOPEDIA_ONLY_TEXT } : {}), sources, fallback, query: scoped };
}
