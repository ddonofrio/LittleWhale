// mcp_tool_search, as plain functions: its description, which lists the tools of the agent's servers within a share
// of the window; how a query ranks the tools (exact names first, then the words of names, descriptions, and
// parameters, as BM25 ranks them, the two rankings fused); which matches are loaded; and the texts the model reads.
// Ported from Unsloth Studio (AGPL-3.0, commit 2453070), studio/backend/core/inference/tools.py: `_mcp_tool_search_spec`,
// `_mcp_summary`, `_mcp_ranked`, `_MCP_VERB_GROUPS`, `_mcp_search_matches`, `_mcp_search_result`, `_mcp_tool_search`.
// Studio ranks with SQLite FTS5 (BM25, Porter stemming); this port ranks the same fields with its own BM25 and a light
// stemmer. It merges DeepSeek Harness's `mcp__<server>__load_tools` (an exact tool name loads that tool). The feature's
// plugin (features/mcp/plugin.mjs) registers the tool and loads what it picks.

/** How many tools a search loads when the model does not say: `_MCP_TOOL_SEARCH_LIMIT`. */
export const SEARCH_LIMIT = 5;

/** The most tools one search loads: `_MCP_TOOL_SEARCH_MAX_LIMIT`. */
export const SEARCH_MAX_LIMIT = 10;

/** The most tool names the description lists: `_MCP_TOOL_SEARCH_MAX_NAMES`. */
export const LISTING_MAX_NAMES = 200;

/** The longest summary of a tool in the listing: `_MCP_TOOL_SEARCH_SUMMARY_CHARS`. */
export const LISTING_SUMMARY_CHARS = 80;

/** The longest summary of a tool in a search result: `_MCP_SUMMARY_CHARS`. */
export const RESULT_SUMMARY_CHARS = 240;

/** The share of the window the tools one search loads may take: `_MCP_TOOL_LOAD_SHARE`. */
export const LOAD_SHARE = 0.5;

/** The most characters of a query that are read: `_MCP_SEARCH_QUERY_CHARS`. */
export const QUERY_MAX_CHARS = 2000;

/** The description's text before the listing: `_mcp_tool_search_spec`. */
export const DESCRIPTION_HEAD = "Find and load MCP tools. The connected MCP servers have the tools named below; one that is not in your tool list must be loaded with this tool before you call it. Search with keywords for the action (or the tool's exact name); the best matches are loaded and you can then call them with their full parameters. Tools:\n";

/** The parameters' descriptions: `_mcp_tool_search_spec`; the limit's range is said in words, as the runtime's schemas take no bounds. */
export const QUERY_DESCRIPTION = "Keywords for the action, or exact tool names.";
export const LIMIT_DESCRIPTION = `How many tools to load, from 1 to ${SEARCH_MAX_LIMIT}. Defaults to ${SEARCH_LIMIT}.`;

/** Sent when the query is empty: `_mcp_tool_search`. The runtime prefixes `Error: `. */
export const EMPTY_QUERY_TEXT = "mcp_tool_search needs a query naming the action you need.";

/**
 * Sent when nothing matches: `_mcp_tool_search`.
 * @param {string} query
 * @returns {string}
 */
export function noMatchText(query) {
  return `No MCP tool matched '${query.trim()}'. Try other keywords, or one of the tool names listed in the mcp_tool_search description.`;
}

/**
 * Sent when every match is too large to load: `_mcp_tool_search`. The runtime prefixes `Error: `.
 * @param {string[]} names
 * @returns {string}
 */
export function tooLargeText(names) {
  return `the matching MCP tools (${names.join(", ")}) are too large for this model's context window.`;
}

/**
 * What a search that loaded tools returns: `_mcp_search_result`, without the schema line under each tool, since the
 * loaded tools are in the next request's tool list with their schemas.
 * @param {{ name: string, description?: string }[]} found
 * @returns {string}
 */
export function loadedText(found) {
  const lines = found.map((tool) => `- ${tool.name}: ${summaryOf(tool.description ?? "")}`);
  return `Loaded ${found.length} MCP tool${found.length === 1 ? "" : "s"}. They are in your tool list now: call the one that fits directly, with the parameters in its schema:\n${lines.join("\n")}`;
}

/**
 * A tool's description shortened to its first sentence: `_mcp_summary`.
 * @param {string} description
 * @param {number} [limit]
 * @returns {string}
 */
export function summaryOf(description, limit = RESULT_SUMMARY_CHARS) {
  let text = String(description ?? "").split(/\s+/).filter(Boolean).join(" ").replace(/^[#\s]+/, "");
  const match = /^(.+?[.!?])(?:\s|$)/.exec(text);
  if (match) text = match[1];
  if (text.length > limit) text = `${text.slice(0, limit - 3).trimEnd()}...`;
  return text;
}

/**
 * The listing of the description: one group per server, a line per tool, stopping at `LISTING_MAX_NAMES` names and
 * at `maxChars` characters, with `- and N more` for a group cut short; at 0 characters only the count is left
 * (`_mcp_tool_search_spec`).
 * @param {{ title: string, tools: { name: string, summary: string }[] }[]} groups  `name` is the tool's name past its server's prefix
 * @param {number | null} maxChars
 * @returns {string}
 */
export function listingOf(groups, maxChars) {
  if (maxChars === 0) return `${groups.reduce((sum, group) => sum + group.tools.length, 0)} tools, found by searching.`;
  let namesLeft = LISTING_MAX_NAMES;
  let charsLeft = maxChars ?? Infinity;
  const parts = [];
  for (const group of groups) {
    const lines = [];
    for (const tool of group.tools) {
      const line = tool.summary ? `- ${tool.name}: ${tool.summary}` : `- ${tool.name}`;
      if (namesLeft <= 0 || line.length > charsLeft) break;
      lines.push(line);
      namesLeft -= 1;
      charsLeft -= line.length + 1;
    }
    if (group.tools.length > lines.length) lines.push(`- and ${group.tools.length - lines.length} more`);
    parts.push(`${group.title.slice(0, RESULT_SUMMARY_CHARS)}:\n${lines.join("\n")}`);
  }
  return parts.join("\n");
}

/**
 * The tool's description, its listing fitted to a budget of tokens: the characters allowed start at four a token and
 * are halved until the whole declaration fits (`_mcp_listing`). Without a budget the listing is whole.
 * @param {{ title: string, tools: { name: string, summary: string }[] }[]} groups
 * @param {number | null} budgetTokens
 * @param {(text: string) => number} tokensOf
 * @returns {string}
 */
export function descriptionOf(groups, budgetTokens, tokensOf) {
  if (!budgetTokens) return DESCRIPTION_HEAD + listingOf(groups, null);
  let maxChars = Math.floor(budgetTokens * 4);
  let text = DESCRIPTION_HEAD + listingOf(groups, maxChars);
  while (maxChars && tokensOf(text) > budgetTokens) {
    maxChars = Math.floor(maxChars / 2);
    text = DESCRIPTION_HEAD + listingOf(groups, maxChars);
  }
  return text;
}

/** Ids and numbers in a query, left out of its words: `_MCP_SEARCH_ID_RE`. */
const ID_PATTERN = /\b(?:\d+|(?=[0-9a-f]*\d)[0-9a-f]{4,})\b/gi;

/** Verbs a user and a tool name may choose differently for one write: `_MCP_VERB_GROUPS`. */
const VERB_GROUPS = [
  ["create", "add", "new", "make", "insert", "append", "post", "reply"],
  ["delete", "remove", "erase", "trash", "drop"],
  ["update", "edit", "change", "modify", "rename", "patch"],
];

/** A verb's forms: `_verb_forms`. */
function verbForms(verb) {
  if (verb === "new") return [verb];
  const stem = verb.endsWith("e") ? verb.slice(0, -1) : verb;
  return [verb, `${verb}s`, `${verb}d`, `${verb}ed`, `${stem}ing`, `${verb}ing`, `${verb}${verb.at(-1)}ed`, `${verb}${verb.at(-1)}ing`, `${verb.endsWith("y") ? verb.slice(0, -1) : verb}ies`];
}

/** Each verb form → the other verbs of its group: `_MCP_VERB_SYNONYMS`. */
const VERB_SYNONYMS = new Map();
for (const group of VERB_GROUPS) {
  for (const verb of group) for (const form of verbForms(verb)) VERB_SYNONYMS.set(form, group.filter((other) => other !== verb));
}

/**
 * A word reduced to a common stem, so that `creates`, `created`, and `creating` match `create`.
 * @param {string} word  lower case
 * @returns {string}
 */
export function stem(word) {
  for (const suffix of ["ing", "ed", "es", "s"]) {
    if (word.length > suffix.length + 2 && word.endsWith(suffix)) {
      const base = word.slice(0, -suffix.length);
      return suffix === "ing" || suffix === "ed" ? base.replace(/e$/, "") : base;
    }
  }
  return word.replace(/e$/, "");
}

/**
 * The words of a text: split at anything but letters and digits and between a lower-case letter and a capital, lower
 * case, stemmed.
 * @param {string} text
 * @returns {string[]}
 */
export function wordsOf(text) {
  return String(text ?? "").replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean).map(stem);
}

/** The name of a tool past its `mcp__<server>__` prefix. */
export function rawNameOf(name) {
  const parts = name.split("__");
  return parts.length >= 3 ? parts.slice(2).join("__") : name;
}

/** BM25 scores of documents for a query's words, by document index; only documents that hold a word. */
function bm25(documents, words) {
  const k1 = 1.2;
  const b = 0.75;
  const average = documents.reduce((sum, document) => sum + document.length, 0) / (documents.length || 1) || 1;
  const scores = new Map();
  for (const word of new Set(words)) {
    const holding = documents.filter((document) => document.includes(word)).length;
    if (!holding) continue;
    const idf = Math.log(1 + (documents.length - holding + 0.5) / (holding + 0.5));
    documents.forEach((document, index) => {
      const count = document.filter((item) => item === word).length;
      if (!count) return;
      const score = (idf * count * (k1 + 1)) / (count + k1 * (1 - b + (b * document.length) / average));
      scores.set(index, (scores.get(index) ?? 0) + score);
    });
  }
  return [...scores.entries()].sort((a, c) => c[1] - a[1] || a[0] - c[0]).map(([index]) => index);
}

/** The constant of reciprocal rank fusion, as Unsloth Studio's knowledge search fuses its rankings (`RRF_K`). */
const RRF_K = 60;

/**
 * The tools a query ranks, best first, and how many lead as exact names (`_mcp_ranked`): a query whose every word is
 * a tool's full or raw name gives those tools only; otherwise exact names first, then the names and the descriptions
 * with parameters, each ranked by BM25, fused by reciprocal rank.
 * @param {{ name: string, description?: string, parameters?: any }[]} tools
 * @param {string} query
 * @returns {{ order: number[], exact: number }}
 */
export function rank(tools, query) {
  if (typeof query !== "string" || !query.trim() || !tools.length) return { order: [], exact: 0 };
  const words = query.split(/[\s,]+/).filter(Boolean).map((word) => word.toLowerCase());
  const byName = new Map();
  tools.forEach((tool, index) => {
    for (const key of new Set([tool.name.toLowerCase(), rawNameOf(tool.name).toLowerCase()])) byName.set(key, [...(byName.get(key) ?? []), index]);
  });
  const exact = [...new Set(words.flatMap((word) => byName.get(word) ?? []))];
  if (exact.length && words.every((word) => byName.has(word))) return { order: exact, exact: exact.length };
  const text = query.slice(0, QUERY_MAX_CHARS);
  const queryWords = wordsOf(text.replace(ID_PATTERN, " "));
  const used = queryWords.length ? queryWords : wordsOf(text);
  const synonyms = [...new Set((text.toLowerCase().match(/[a-z]+/g) ?? []).flatMap((word) => VERB_SYNONYMS.get(word) ?? []))].map(stem);
  const names = tools.map((tool) => wordsOf(tool.name.replace(/[_\-.]+/g, " ")));
  const texts = tools.map((tool) => {
    const properties = tool.parameters?.properties && typeof tool.parameters.properties === "object" ? tool.parameters.properties : {};
    const params = Object.entries(properties).map(([key, value]) => `${key} ${value?.description ?? ""}`).join(" ");
    return wordsOf(`${tool.description ?? ""} ${params}`);
  });
  const fused = new Map();
  for (const ranking of [bm25(names, [...used, ...synonyms]), bm25(texts, used)]) {
    ranking.forEach((index, position) => fused.set(index, (fused.get(index) ?? 0) + 1 / (RRF_K + position + 1)));
  }
  const ranked = [...fused.entries()].sort((a, c) => c[1] - a[1] || a[0] - c[0]).map(([index]) => index);
  return { order: [...new Set([...exact, ...ranked])], exact: exact.length };
}

/**
 * A search's limit, as the model gave it or the default: `_mcp_search_limit`.
 * @param {unknown} limit
 * @returns {number}
 */
export function limitOf(limit) {
  if (typeof limit !== "number" || !Number.isFinite(limit)) return SEARCH_LIMIT;
  return Math.max(1, Math.min(SEARCH_MAX_LIMIT, Math.trunc(limit)));
}

/**
 * The tools a search loads and the matches too large to (`_mcp_search_matches`): the best `limit` (at least every
 * exact name), each kept while the ones kept fit `LOAD_SHARE` of a known window.
 * @param {object} input
 * @param {{ name: string, description?: string, parameters?: any }[]} input.tools
 * @param {string} input.query
 * @param {unknown} [input.limit]
 * @param {number | null} input.window
 * @param {(tool: object) => number} input.tokensOf  a tool's schema, in tokens
 * @returns {{ found: object[], tooLarge: object[] }}
 */
export function pick({ tools, query, limit, window, tokensOf }) {
  const { order, exact } = rank(tools, query);
  const picked = order.slice(0, Math.max(limitOf(limit), exact)).map((index) => tools[index]);
  const room = window ? window * LOAD_SHARE : Infinity;
  const found = [];
  let used = 0;
  for (const tool of picked) {
    const cost = tokensOf(tool);
    if (used + cost > room) continue;
    found.push(tool);
    used += cost;
  }
  return { found, tooLarge: picked.filter((tool) => !found.includes(tool)) };
}
