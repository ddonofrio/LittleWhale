# web-search

## What it does

Where the engine's own web search reads: the [web](../../tools/web/README.md) family's `web_search` and the [research](../../tools/research/README.md) family's runs search through it. It reads a public results page with the encyclopedia as its fallback, the encyclopedia alone, or a search server the user runs; none needs an account, and no search depends on one engine's page staying as it is.

## How to use it

| Option | Kind | Effect | all four presets |
|---|---|---|---|
| `searchBackend` | select | `duckduckgo` (DuckDuckGo's results page, Wikipedia as the fallback), `wikipedia` (Wikipedia's search API alone), `searxng` (your SearXNG server, Wikipedia as the fallback) | duckduckgo |
| `searchServerURL` | text | The SearXNG server, for `searxng`; its `json` format must be on | empty |
| `searchPageURL` (advanced) | text | The results page; empty for DuckDuckGo's (`https://html.duckduckgo.com/html/`) | empty |
| `encyclopediaURL` (advanced) | text | The MediaWiki search API; empty for English Wikipedia's (`https://en.wikipedia.org/w/api.php`) | empty |

DeepSeek Harness's own search needs a DeepSeek key and Kilo Code's needs Kilo's or another company's service, so every preset takes the backend Unsloth Studio's comes closest to. An agent may have its own values (`agentOptions[agent]["web-search"]`).

```js
options: { "web-search": { searchBackend: "searxng", searchServerURL: "http://localhost:8888" } },
```

A search, in order: the query is cleaned of credentials and personal data ([query.mjs](query.mjs)), and not sent when nothing public remains; it is scoped to the agent's allowed domains when the [network-egress](../network-egress/README.md) feature sets some; the backend is asked (10 seconds to answer, a megabyte read at most) for five results, or twenty under a website policy; results the policy refuses are dropped; with nothing usable, Wikipedia is asked within 5 seconds, and its results come under `General web search was unavailable or returned no usable results. These are Wikipedia-only encyclopedia results, not current web coverage.`; a backend's failure is reported only when nothing came back: `Search failed: the search engines are rate limiting this machine. …` for DuckDuckGo's bot challenge or HTTP 403 and 429, `Search failed: the search engines could not be reached within 10s, …`, or `Search failed: <reason>`. A search the policy left empty says `No results found within the website access limits.`.

With the `searxng` backend and no `searchServerURL`, `web_search` is not offered and a note says why: `The tool web_search is not offered to Lead: the search backend is your own search server, and searchServerURL names none.` A research run is refused the same way.

Behaviors: `redirects-unwrapped`, `encyclopedia-fallback`, `refusal-reported`, `query-cleaned`, `server-unnamed`.

## How it works

The feature mounts nothing (`compile` returns `{}`). Its seam is the families' imports:

| File | Holds |
|---|---|
| [rules.mjs](rules.mjs) | `searchSettings(definition, agent, options)`, an agent's search settings; `searchRefusal(settings)`; `webPolicy(definition, agent, options)`, the agent's website policy and network from network-egress's options |
| [search.mjs](search.mjs) | Plain functions: DuckDuckGo's page parsed (redirects `//duckduckgo.com/l/?uddg=…` unwrapped, ads on `duckduckgo.com` dropped, its challenge page recognized), Wikipedia's and SearXNG's answers read, the policy's filter, the sources, the texts |
| [query.mjs](query.mjs) | The query's cleaning |
| [backend.mjs](backend.mjs) | `searchWeb({ query, settings, policy, maxResults, signal })`: one search over HTTP, as above. Research runs call it |
| [provider.mjs](provider.mjs) | The Cordis plugin the web family mounts in an agent's web group: it registers `searchWeb` with DeepSeek Harness's web service (`ctx.web.registerSearchProvider`, id `littlewhale`) with the agent's settings and policy |

The tests search a loopback search engine, encyclopedia, and search server ([e2e/search-site.mjs](e2e/search-site.mjs)), which the web and research families' tests use too. [e2e/live.e2e.mjs](e2e/live.e2e.mjs) makes one real search through the default backend in live mode, and is skipped, saying why, when DuckDuckGo refuses or does not answer.

## What it took from which project

Unsloth Studio (AGPL-3.0, commit 2453070): `studio/backend/core/inference/tools.py` (`_web_search`'s order, `_wikipedia_search`, `_usable_search_results`, `_search_failure_message`, the empty texts, the five results and fourfold overfetch, the 10- and 5-second limits) and `studio/backend/core/research/redaction.py` (the query's cleaning). Studio reads results pages through the `ddgs` library across several engines; this feature reads DuckDuckGo's page itself and offers SearXNG instead. The failure texts name `web_fetch` where Studio's own tool takes a `url`, and drop Studio's advice to restart it behind a proxy. The search service it registers with is DeepSeek Harness's (MIT).

## Limits

- DuckDuckGo may answer automated requests with a challenge page at times; Wikipedia then answers alone.
- Only DuckDuckGo's HTML layout is read; another engine's page at `searchPageURL` is not.
- The Authorization-header grammar of Studio's query cleaning is reduced to one `Authorization: <scheme> <credentials>` pattern and its echoes; the other passes are Studio's.
- Searches go out from the runtime directly: the website policy and the metadata refusal apply, `public-only` does not.
- Studio's image search is not offered.
