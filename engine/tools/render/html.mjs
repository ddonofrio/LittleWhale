// The render_html tool's rules, as pure functions: Unsloth Studio's check of the page, its result texts, and its
// test of whether a page reaches the network. Ported from Unsloth Studio,
// vendor/unsloth/studio/backend/core/inference/tools.py (`_render_html_result`, `_RENDER_HTML_NETWORK_RE`,
// `_JS_BLOCK_COMMENT_RE`, `_render_html_reaches_network`; commit 2453070, AGPL-3.0).

/** Sent when the call has no page: Unsloth Studio's text, whose "Error: " DeepSeek Harness adds to every failed call. */
export const NO_CODE = "render_html requires a non-empty code string.";

/** Characters of a title kept (Unsloth Studio's `title.strip()[:120]`). */
export const TITLE_CHARS = 120;

/** What the client is told about how to draw a page: in a frame allowed scripts and nothing else. */
export const SANDBOX = "allow-scripts";

/**
 * The result the model reads after a page is shown (Unsloth Studio's texts).
 * @param {string | null} title
 * @returns {string}
 */
export function renderedText(title) {
  return title
    ? `Rendered HTML canvas: ${title}. Do not call render_html again in this response unless the user asks for changes. For a later user request for a new canvas, call render_html once.`
    : "Rendered HTML canvas. Do not call render_html again in this response unless the user asks for changes. For a later user request for a new canvas, call render_html once.";
}

/** Code that reaches the network, or navigates away (Unsloth Studio's `_RENDER_HTML_NETWORK_RE`). */
const NETWORK = new RegExp(
  [
    String.raw`\bfetch\s*\(`,
    "XMLHttpRequest",
    String.raw`\bWebSocket\b`,
    String.raw`\bEventSource\b`,
    String.raw`\bsendBeacon\b`,
    String.raw`\bimportScripts\b`,
    String.raw`navigator\s*\.\s*serviceWorker`,
    // Workers run scripts this static scan cannot see.
    String.raw`\bnew\s+(?:Shared)?Worker\s*\(`,
    "@import",
    String.raw`url\(\s*["']?\s*(?:https?:|/)`,
    String.raw`<script[^>]*\bsrc\s*=`,
    String.raw`\b(?:src|href|srcset)\s*=\s*["']?\s*(?:https?:|/)`,
    // Navigation sinks; reload()/history.back do not navigate to a new URL.
    String.raw`\blocation\s*\.\s*(?:assign|replace)\s*\(`,
    String.raw`\bwindow\s*\.\s*open\s*\(`,
    String.raw`\b(?:window\s*\.\s*)?location(?:\s*\.\s*href)?\s*=\s*["'` + "`" + String.raw`]?\s*(?:https?:|/)`,
    // Bracket-access obfuscation: window['fetch'](...), self["open"](...).
    String.raw`\[\s*["'](?:fetch|open|XMLHttpRequest|WebSocket|EventSource|importScripts|sendBeacon|serviceWorker)["']\s*\]`,
    // Anchored to location so str['replace'](...) stays static.
    String.raw`(?:\blocation|\[\s*["']location["']\s*\])\s*\[\s*["'](?:assign|replace)["']\s*\]\s*\(`,
    String.raw`(?:\blocation|\[\s*["']location["']\s*\])\s*\[\s*["']href["']\s*\]\s*=\s*["'` + "`" + String.raw`]?\s*(?:https?:|/)`,
    // Anchored to a host object so a plain obj['a'+'b'] stays safe.
    String.raw`\b(?:window|self|globalThis|top|parent|frames)\s*\[[^\]]*(?:["']\s*\+|\+\s*["'])[^\]]*\]`,
    // Meta-refresh to a URL; a bare self-reload has no url=.
    String.raw`<meta\b(?=[^>]*http-equiv\s*=\s*["']?\s*refresh)(?=[^>]*\burl\s*=)`,
    String.raw`\bwss?://`,
  ].join("|"),
  "i",
);

/** Block comments, which the test ignores; line comments are kept, since stripping them would eat the // of URLs. */
const BLOCK_COMMENT = /\/\*[\s\S]*?\*\//g;

/**
 * Whether a page's code reaches the network or navigates away.
 * @param {string} code
 * @returns {boolean}
 */
export function reachesNetwork(code) {
  return typeof code === "string" && NETWORK.test(code.replace(BLOCK_COMMENT, ""));
}

/**
 * The page a call describes, or the sentence that refuses it.
 * @param {{ code?: unknown, title?: unknown }} args
 * @returns {{ page: { title: string | null, html: string, network: boolean } } | { error: string }}
 */
export function pageOf(args) {
  const code = args?.code;
  if (typeof code !== "string" || !code.trim()) return { error: NO_CODE };
  const title = typeof args.title === "string" && args.title.trim() ? args.title.trim().slice(0, TITLE_CHARS) : null;
  return { page: { title, html: code, network: reachesNetwork(code) } };
}
