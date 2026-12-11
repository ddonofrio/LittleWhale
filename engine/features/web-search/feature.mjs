// The web-search feature: where the engine's own web search reads, which the `web_search` tool and research runs
// share: a public results page with the encyclopedia as its fallback, the encyclopedia alone, or a search server the
// user runs; none needs an account. It mounts nothing itself: the web and research families read its options at
// compile time (rules.mjs); its provider (provider.mjs), which the web family mounts, and its backend (backend.mjs),
// which research runs call, do the searching.
import { BACKENDS } from "./search.mjs";

const BACKEND_TEXT = {
  duckduckgo: ["Public results page", "DuckDuckGo's results page, read as a browser reads it, with Wikipedia's search as the fallback. Needs no account; the engine may refuse automated requests at times."],
  wikipedia: ["Encyclopedia only", "Wikipedia's search API alone: articles, not current web coverage. Needs no account."],
  searxng: ["Your search server", "A SearXNG server you run, at searchServerURL, with its json format turned on; Wikipedia is the fallback."],
};

export default {
  id: "web-search",
  title: "Web search",
  summary: "Where web_search and research runs search: a public results page, the encyclopedia, or your own search server.",
  options: [
    {
      id: "searchBackend",
      kind: "select",
      label: "Search backend",
      help: "Where web_search and research runs search. None needs an account.",
      choices: BACKENDS.map((id) => ({ id, label: BACKEND_TEXT[id][0], help: BACKEND_TEXT[id][1] })),
      presets: { littlewhale: "duckduckgo", deepseek: "duckduckgo", kilo: "duckduckgo", unsloth: "duckduckgo" },
      from: { deepseek: "web search provider (DeepSeek's, needs its key)", kilo: "websearch (Kilo's or Exa's service)", unsloth: "ddgs metasearch with a Wikipedia fallback" },
    },
    {
      id: "searchServerURL",
      kind: "text",
      maxLength: 2048,
      label: "Search server",
      help: "The address of your SearXNG server, such as http://localhost:8888.",
      presets: { littlewhale: "", deepseek: "", kilo: "", unsloth: "" },
      when: { option: "searchBackend", is: ["searxng"] },
    },
    {
      id: "searchPageURL",
      kind: "text",
      maxLength: 2048,
      advanced: true,
      label: "Results page address",
      help: "Where the public results page is read; empty for DuckDuckGo's (https://html.duckduckgo.com/html/). For a mirror or a test.",
      presets: { littlewhale: "", deepseek: "", kilo: "", unsloth: "" },
      when: { option: "searchBackend", is: ["duckduckgo"] },
    },
    {
      id: "encyclopediaURL",
      kind: "text",
      maxLength: 2048,
      advanced: true,
      label: "Encyclopedia API address",
      help: "The MediaWiki search API the encyclopedia backend and the fallback read; empty for English Wikipedia's (https://en.wikipedia.org/w/api.php).",
      presets: { littlewhale: "", deepseek: "", kilo: "", unsloth: "" },
      from: { unsloth: "_wikipedia_search" },
    },
  ],
  behaviors: [
    { id: "redirects-unwrapped", text: "A results page's redirect links are unwrapped to the addresses they lead to, and its ads are left out.", on: "scripted" },
    { id: "encyclopedia-fallback", text: "When the results page finds nothing, the encyclopedia answers, under the notice General web search was unavailable or returned no usable results. …", on: "scripted" },
    { id: "refusal-reported", text: "A search engine that refuses automated requests, with nothing from the encyclopedia, fails with Search failed: the search engines are rate limiting this machine. …", on: "scripted" },
    { id: "query-cleaned", text: "A query is sent without the email addresses, credentials, and other personal data it holds.", on: "scripted" },
    { id: "server-unnamed", text: "With the search server backend and no searchServerURL, web_search is not offered and a note says why.", on: "scripted" },
  ],
  /** The web and research families mount the feature's work; the feature itself mounts nothing. */
  compile() {
    return {};
  },
};
