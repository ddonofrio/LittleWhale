// A search engine, an encyclopedia, a search server, and the pages they find, on the loopback interface, for the
// end-to-end tests of web_search and of research runs: no test touches the network. The results page is shaped as
// DuckDuckGo's HTML page (redirect links, snippets, an ad), the encyclopedia as Wikipedia's search API, the search
// server as SearXNG's JSON. Each records the queries it receives. Closed when the test ends.
import { createServer } from "node:http";

/** The pages the site serves, by path: what a search finds and a run reads. */
export const PAGES = {
  "/pages/blue-whale": { title: "Blue whale facts", snippet: "Blue whales eat krill, up to four tonnes a day.", body: "<h1>Blue whale</h1><p>Blue whales eat krill, up to four tonnes a day in summer.</p>" },
  "/pages/krill": { title: "Krill and the ocean", snippet: "Krill are small crustaceans that swarm in cold seas.", body: "<h1>Krill</h1><p>Krill are small crustaceans that swarm in cold seas.</p>" },
  "/pages/migration": { title: "Whale migration", snippet: "Humpback whales migrate up to 8,000 km.", body: "<h1>Migration</h1><p>Humpback whales migrate up to 8,000 km each year.</p>" },
};

/**
 * The default results of a query: the site's pages, and one on another domain (`ocean.example.org`).
 * @param {string} base
 * @returns {{ url: string, title: string, snippet: string }[]}
 */
export function defaultResults(base) {
  return [
    ...Object.entries(PAGES).map(([path, page]) => ({ url: `${base}${path}`, title: page.title, snippet: page.snippet })),
    { url: "https://ocean.example.org/whales", title: "Ocean guide", snippet: "Whales of every ocean." },
  ];
}

/** HTML escaping for the fixture's pages. */
const escape = (text) => String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/**
 * A results page shaped as DuckDuckGo's: an ad first, then each result with a redirect link and a snippet.
 * @param {{ url: string, title: string, snippet: string }[]} results
 * @returns {string}
 */
export function resultsPageHtml(results) {
  const ad = `<div class="result results_links results_links_deep result--ad"><h2 class="result__title"><a rel="nofollow" class="result__a" href="https://duckduckgo.com/y.js?ad_domain=shop.example&amp;u3=x">Buy whales</a></h2><a class="result__snippet" href="#">An ad.</a></div>`;
  const items = results.map((result) => `<div class="result results_links results_links_deep web-result "><div class="links_main links_deep result__body"><h2 class="result__title"><a rel="nofollow" class="result__a" href="//duckduckgo.com/l/?uddg=${encodeURIComponent(result.url)}&amp;rut=abc">${escape(result.title).replace(/whale/i, "<b>$&</b>")}</a></h2><div class="result__extras"><a class="result__url" href="${escape(result.url)}">${escape(result.url)}</a></div><a class="result__snippet" href="${escape(result.url)}">${escape(result.snippet)}</a></div></div>`);
  return `<!DOCTYPE html><html><head><title>DuckDuckGo</title></head><body><div id="links" class="results">${ad}${items.join("")}</div></body></html>`;
}

/** The page DuckDuckGo answers automated requests with. */
export const REFUSAL_PAGE = `<html><body><div class="anomaly-modal__title">Unfortunately, bots use DuckDuckGo too.</div><form id="challenge-form"></form></body></html>`;

/**
 * Start the site.
 * @param {import("node:test").TestContext} t
 * @param {object} [options]
 * @param {"results" | "refuse" | "empty" | "down"} [options.page]  what the results page answers
 * @param {"results" | "empty"} [options.encyclopedia]
 * @param {(query: string, base: string) => { url: string, title: string, snippet: string }[]} [options.results]
 * @returns {Promise<{ base: string, pageURL: string, apiURL: string, serverURL: string, queries: { page: string[], api: string[], server: string[] }, fetched: string[], set: (options: object) => void }>}
 */
export async function startSearchSite(t, options = {}) {
  const state = { page: "results", encyclopedia: "results", results: (_query, base) => defaultResults(base), ...options };
  const queries = { page: [], api: [], server: [] };
  const fetched = [];
  let base = "";
  const server = createServer(async (request, response) => {
    const url = new URL(request.url, base);
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const form = new URLSearchParams(Buffer.concat(chunks).toString("utf8"));
    if (url.pathname === "/html/") {
      const query = form.get("q") ?? url.searchParams.get("q") ?? "";
      queries.page.push(query);
      if (state.page === "down") {
        response.writeHead(503, { "content-type": "text/plain" });
        return response.end("Unavailable");
      }
      if (state.page === "refuse") {
        response.writeHead(202, { "content-type": "text/html; charset=utf-8" });
        return response.end(REFUSAL_PAGE);
      }
      response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      return response.end(resultsPageHtml(state.page === "empty" ? [] : state.results(query, base)));
    }
    if (url.pathname === "/w/api.php") {
      const query = url.searchParams.get("srsearch") ?? "";
      queries.api.push(query);
      const search = state.encyclopedia === "empty" ? [] : [
        { title: "Blue whale", snippet: 'The <span class="searchmatch">blue whale</span> is a marine mammal &amp; eats krill.' },
        { title: "Krill", snippet: "Krill are small crustaceans." },
      ];
      response.writeHead(200, { "content-type": "application/json" });
      return response.end(JSON.stringify({ batchcomplete: "", query: { searchinfo: { totalhits: search.length }, search } }));
    }
    if (url.pathname === "/search") {
      const query = url.searchParams.get("q") ?? "";
      queries.server.push(query);
      if (url.searchParams.get("format") !== "json") {
        response.writeHead(403, { "content-type": "text/plain" });
        return response.end("Forbidden");
      }
      const results = state.results(query, base).map((result) => ({ url: result.url, title: result.title, content: result.snippet, engine: "fixture" }));
      response.writeHead(200, { "content-type": "application/json" });
      return response.end(JSON.stringify({ query, number_of_results: results.length, results }));
    }
    if (url.pathname.startsWith("/wiki/")) {
      fetched.push(url.pathname);
      response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      return response.end(`<html><head><title>${escape(decodeURIComponent(url.pathname.slice(6)))}</title></head><body><p>The blue whale eats krill.</p></body></html>`);
    }
    const page = PAGES[url.pathname];
    if (page) {
      fetched.push(url.pathname);
      response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      return response.end(`<html><head><title>${escape(page.title)}</title></head><body>${page.body}</body></html>`);
    }
    response.writeHead(404, { "content-type": "text/plain" });
    response.end("Not here.");
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  t.after(() => new Promise((resolve) => {
    server.closeAllConnections?.();
    server.close(resolve);
  }));
  return {
    base,
    pageURL: `${base}/html/`,
    apiURL: `${base}/w/api.php`,
    serverURL: base,
    queries,
    fetched,
    set: (next) => Object.assign(state, next),
  };
}
