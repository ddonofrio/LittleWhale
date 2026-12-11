import assert from "node:assert/strict";
import { test } from "node:test";
import { searchWeb } from "./backend.mjs";
import { REFUSAL_PAGE, resultsPageHtml } from "./e2e/search-site.mjs";
import {
  articleURL, decodeEntities, ENCYCLOPEDIA_ONLY_TEXT, isRefusalPage, NO_ALLOWED_RESULTS_TEXT, parseEncyclopedia, parseResultsPage, parseSearchServer, PRIVATE_QUERY_TEXT,
  RATE_LIMITED_TEXT, searchServerAddress, sourcesOf, unwrapLink, usableResults,
} from "./search.mjs";

const PAGE = "https://html.duckduckgo.com/html/";
const RESULTS = [
  { url: "https://a.example.com/one", title: "Blue whale facts", snippet: "Blue whales eat krill." },
  { url: "https://b.example.org/two?x=1&y=2", title: "Krill", snippet: "Small crustaceans." },
];

test("a results page yields each result's unwrapped address, title, and snippet, and no ad", () => {
  assert.deepEqual(parseResultsPage(resultsPageHtml(RESULTS), PAGE), [
    { href: "https://a.example.com/one", title: "Blue whale facts", body: "Blue whales eat krill." },
    { href: "https://b.example.org/two?x=1&y=2", title: "Krill", body: "Small crustaceans." },
  ]);
});

test("a redirect link is unwrapped, a direct link is kept, and a link staying on DuckDuckGo is dropped", () => {
  assert.equal(unwrapLink("//duckduckgo.com/l/?uddg=https%3A%2F%2Fx.org%2Fa&amp;rut=1", PAGE), "https://x.org/a");
  assert.equal(unwrapLink("https://x.org/b", PAGE), "https://x.org/b");
  assert.equal(unwrapLink("https://duckduckgo.com/y.js?ad_domain=a", PAGE), null);
  assert.equal(unwrapLink("javascript:alert(1)", PAGE), null);
});

test("entities are decoded, named and numeric", () => {
  assert.equal(decodeEntities("a &amp; b &#39;c&#x27; &lt;d&gt; &unknown;"), "a & b 'c' <d> &unknown;");
});

test("DuckDuckGo's challenge page and a 429 are refusals; an empty results page is not", () => {
  assert.equal(isRefusalPage(202, REFUSAL_PAGE), true);
  assert.equal(isRefusalPage(429, ""), true);
  assert.equal(isRefusalPage(200, resultsPageHtml([])), false);
});

test("an encyclopedia answer becomes article addresses on the API's own site, snippets without markup", () => {
  const api = "https://en.wikipedia.org/w/api.php";
  assert.equal(articleURL(api, "Blue whale"), "https://en.wikipedia.org/wiki/Blue_whale");
  assert.deepEqual(parseEncyclopedia({ query: { search: [{ title: "Blue whale", snippet: 'The <span class="searchmatch">blue</span> whale &amp; krill' }, { title: " " }] } }, api), [
    { href: "https://en.wikipedia.org/wiki/Blue_whale", title: "Blue whale", body: "The blue whale & krill" },
  ]);
  assert.throws(() => parseEncyclopedia({ error: { code: "x" } }, api), /Wikipedia search API returned an error/);
});

test("a search server is asked for JSON at /search, and its results are read", () => {
  assert.equal(searchServerAddress("http://localhost:8888", "blue whale"), "http://localhost:8888/search?q=blue+whale&format=json");
  assert.equal(searchServerAddress("http://h/searx/", "x"), "http://h/searx/search?q=x&format=json");
  assert.deepEqual(parseSearchServer({ results: [{ url: "https://x.org", title: "<b>X</b>", content: "c" }] }), [{ href: "https://x.org", title: "X", body: "c" }]);
  assert.throws(() => parseSearchServer("<html>"), /json format/);
});

test("results a website policy refuses are dropped", () => {
  const results = [{ href: "https://a.example.com/x" }, { href: "https://b.example.org/y" }, { href: "http://169.254.169.254/" }];
  assert.deepEqual(usableResults(results, { allowed: [], blocked: ["example.org"] }).map((item) => item.href), ["https://a.example.com/x"]);
  assert.deepEqual(usableResults(results, { allowed: ["example.org"], blocked: [] }).map((item) => item.href), ["https://b.example.org/y"]);
});

test("sources are at most the limit, each address once, on one line each", () => {
  const results = [{ href: "https://a/1", title: " A\n title ", body: "x\n y" }, { href: "https://a/1", title: "again", body: "" }, { href: "https://a/2", title: "", body: "" }];
  assert.deepEqual(sourcesOf(results, 5), [{ url: "https://a/1", title: "A title", snippet: "x y" }, { url: "https://a/2", title: "https://a/2" }]);
  assert.equal(sourcesOf(results, 1).length, 1);
});

/** A fake HTTP client: answers by path, and records each request. */
function fakeFetch(routes) {
  const seen = [];
  const fetchImpl = async (url, init = {}) => {
    const parsed = new URL(url);
    seen.push({ url: parsed, body: init.body ? String(init.body) : "" });
    const route = routes[parsed.pathname];
    if (!route) return new Response("no", { status: 404 });
    const { status = 200, body } = typeof route === "function" ? route(parsed, init) : route;
    if (status === "refused") throw Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNREFUSED" } });
    return new Response(typeof body === "string" ? body : JSON.stringify(body), { status });
  };
  return { fetchImpl, seen };
}

const SETTINGS = { backend: "duckduckgo", searchPageURL: "http://site.test/html/", encyclopediaURL: "http://site.test/w/api.php", searchServerURL: "" };
const ENCYCLOPEDIA = { body: { query: { search: [{ title: "Blue whale", snippet: "eats krill" }] } } };

test("a search reads the results page and returns its sources", async () => {
  const { fetchImpl, seen } = fakeFetch({ "/html/": { body: resultsPageHtml(RESULTS) } });
  const found = await searchWeb({ query: "blue whale diet", settings: SETTINGS, fetch: fetchImpl });
  assert.deepEqual(found.sources.map((source) => source.url), RESULTS.map((result) => result.url));
  assert.equal(found.content, undefined);
  assert.equal(new URLSearchParams(seen[0].body).get("q"), "blue whale diet");
});

test("a results page that finds nothing falls back to the encyclopedia, with its notice", async () => {
  const { fetchImpl } = fakeFetch({ "/html/": { body: resultsPageHtml([]) }, "/w/api.php": ENCYCLOPEDIA });
  const found = await searchWeb({ query: "blue whale", settings: SETTINGS, fetch: fetchImpl });
  assert.equal(found.content, ENCYCLOPEDIA_ONLY_TEXT);
  assert.deepEqual(found.sources, [{ url: "http://site.test/wiki/Blue_whale", title: "Blue whale", snippet: "eats krill" }]);
});

test("a refused search with no fallback result fails with Studio's rate-limit sentence", async () => {
  const { fetchImpl } = fakeFetch({ "/html/": { status: 202, body: REFUSAL_PAGE }, "/w/api.php": { body: { query: { search: [] } } } });
  await assert.rejects(searchWeb({ query: "blue whale", settings: SETTINGS, fetch: fetchImpl }), { message: RATE_LIMITED_TEXT });
});

test("an unreachable backend fails with a sentence naming why", async () => {
  const { fetchImpl } = fakeFetch({ "/html/": { status: "refused" }, "/w/api.php": { status: "refused" } });
  await assert.rejects(searchWeb({ query: "blue whale", settings: SETTINGS, fetch: fetchImpl }), { message: "Search failed: ECONNREFUSED reaching site.test" });
});

test("the encyclopedia backend asks only the encyclopedia, without the fallback notice", async () => {
  const { fetchImpl, seen } = fakeFetch({ "/w/api.php": ENCYCLOPEDIA });
  const found = await searchWeb({ query: "blue whale", settings: { ...SETTINGS, backend: "wikipedia" }, fetch: fetchImpl });
  assert.equal(found.content, undefined);
  assert.equal(found.sources.length, 1);
  assert.deepEqual(seen.map((item) => item.url.pathname), ["/w/api.php"]);
  assert.equal(seen[0].url.searchParams.get("srsearch"), "blue whale");
});

test("the search server backend reads SearXNG's JSON", async () => {
  const { fetchImpl, seen } = fakeFetch({ "/search": { body: { results: [{ url: "https://x.org/a", title: "A", content: "aa" }] } } });
  const found = await searchWeb({ query: "q", settings: { ...SETTINGS, backend: "searxng", searchServerURL: "http://server.test" }, fetch: fetchImpl });
  assert.deepEqual(found.sources, [{ url: "https://x.org/a", title: "A", snippet: "aa" }]);
  assert.equal(seen[0].url.host, "server.test");
});

test("under an allow list the query is scoped and results outside it are dropped", async () => {
  const { fetchImpl, seen } = fakeFetch({ "/html/": { body: resultsPageHtml(RESULTS) } });
  const found = await searchWeb({ query: "whales", settings: SETTINGS, policy: { allowed: ["example.com"], blocked: [] }, fetch: fetchImpl });
  assert.equal(new URLSearchParams(seen[0].body).get("q"), "whales (site:example.com)");
  assert.deepEqual(found.sources.map((source) => source.url), ["https://a.example.com/one"]);
});

test("when the policy refuses every result, the search says so rather than failing", async () => {
  const { fetchImpl } = fakeFetch({ "/html/": { body: resultsPageHtml(RESULTS) } });
  const found = await searchWeb({ query: "whales", settings: SETTINGS, policy: { allowed: [], blocked: ["example.com", "example.org", "site.test"] }, fetch: fetchImpl });
  assert.deepEqual(found, { content: NO_ALLOWED_RESULTS_TEXT, sources: [], fallback: false, query: "whales" });
});

test("a query's email address is removed before it is sent; a query of only private data is not sent", async () => {
  const { fetchImpl, seen } = fakeFetch({ "/html/": { body: resultsPageHtml(RESULTS) } });
  await searchWeb({ query: "whale songs jane.doe@example.com", settings: SETTINGS, fetch: fetchImpl });
  assert.equal(new URLSearchParams(seen[0].body).get("q"), "whale songs");
  await assert.rejects(searchWeb({ query: "jane.doe@example.com", settings: SETTINGS, fetch: fetchImpl }), { message: PRIVATE_QUERY_TEXT });
  assert.equal(seen.length, 1);
});

test("at most five results come back", async () => {
  const many = Array.from({ length: 9 }, (_, index) => ({ url: `https://x.org/${index}`, title: `T${index}`, snippet: "s" }));
  const { fetchImpl } = fakeFetch({ "/html/": { body: resultsPageHtml(many) } });
  const found = await searchWeb({ query: "q", settings: SETTINGS, fetch: fetchImpl });
  assert.equal(found.sources.length, 5);
});
