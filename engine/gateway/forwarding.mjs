// The rules of forwarding, as plain functions: how a gateway path splits into a node's token, a route, and the rest;
// which address and headers a request takes to the provider; which headers of the answer come back; and which
// answers the gateway may parse. Sending anything is exchange.mjs's job.

/** The wire formats a route may speak, and the header each sends its key in. */
const KEY_HEADERS = {
  openai: { name: "authorization", value: (key) => `Bearer ${key}` },
  anthropic: { name: "x-api-key", value: (key) => key },
  google: { name: "x-goog-api-key", value: (key) => key },
  azure: { name: "api-key", value: (key) => key },
  other: { name: "authorization", value: (key) => `Bearer ${key}` },
};

/** The wire formats a route may speak. */
export const APIS = Object.keys(KEY_HEADERS);

/** Headers that belong to one connection, not to the message (RFC 9110, section 7.6.1), and `expect`, which the gateway answers itself. */
const HOP_BY_HOP = new Set(["connection", "keep-alive", "proxy-authenticate", "proxy-authorization", "proxy-connection", "te", "trailer", "transfer-encoding", "upgrade", "expect"]);

/** Credentials the runtime may send with a request; the route's own key replaces them. */
const CREDENTIALS = new Set(["authorization", "x-api-key", "api-key", "x-goog-api-key"]);

/** Headers the gateway sets itself on a request it forwards. */
const RESET_ON_REQUEST = new Set(["host", "content-length"]);

/** Headers that stop being true when the gateway rewrites an answer's body. */
const BODY_HEADERS = new Set(["content-length", "content-encoding"]);

/** The headers a message's `connection` header names, which also belong to the connection. */
function namedByConnection(headers) {
  const value = headers.connection;
  const list = Array.isArray(value) ? value.join(",") : (value ?? "");
  return new Set(list.split(",").map((name) => name.trim().toLowerCase()).filter(Boolean));
}

/**
 * What a request's path says: the node's token, the route's id, the path below the route, and the query.
 * @param {string} url  the request's target as it arrived, such as `/<token>/<route>/chat/completions?x=1`
 * @returns {{token: string, routeId: string, rest: string, query: string} | null}  null when it names no token
 */
export function parseGatewayPath(url) {
  if (!url.startsWith("/")) return null;
  const mark = url.indexOf("?");
  const pathname = mark < 0 ? url : url.slice(0, mark);
  const query = mark < 0 ? "" : url.slice(mark);
  const parts = pathname.split("/");
  if (!parts[1]) return null;
  let routeId = parts[2] ?? "";
  try {
    routeId = decodeURIComponent(routeId);
  } catch {
    // A route id that is not valid percent-encoding matches no route, and the request is answered 404.
  }
  return { token: parts[1], routeId, rest: parts.slice(3).join("/"), query };
}

/**
 * The provider's address for a request: the route's base URL, the path below the route, and the request's query
 * as it was sent, after any query the base URL has of its own.
 * @param {string} baseURL
 * @param {string} rest  the path below the route, without its leading slash
 * @param {string} query  the request's query with its `?`, or empty
 * @returns {string}
 */
export function upstreamURL(baseURL, rest, query) {
  const target = new URL(baseURL);
  const own = target.search;
  target.search = "";
  target.hash = "";
  const base = target.href.replace(/\/+$/, "");
  const path = rest ? `${base}/${rest}` : base;
  if (own && query) return `${path}${own}&${query.slice(1)}`;
  return `${path}${own || query}`;
}

/**
 * The headers a request takes to the provider: the runtime's, without hop-by-hop headers, `host`, the length,
 * credentials, and every `x-littlewhale-*` label; then the route's own headers; then the route's key in the header
 * its wire format uses.
 * @param {Record<string, string | string[] | undefined>} incoming  the runtime's headers, names in lower case
 * @param {import("./types.mjs").Route} route
 * @returns {Record<string, string>}
 */
export function upstreamHeaders(incoming, route) {
  const named = namedByConnection(incoming);
  const headers = {};
  for (const [name, value] of Object.entries(incoming)) {
    if (value === undefined || HOP_BY_HOP.has(name) || named.has(name) || CREDENTIALS.has(name) || RESET_ON_REQUEST.has(name) || name.startsWith("x-littlewhale-")) continue;
    headers[name] = Array.isArray(value) ? value.join(", ") : value;
  }
  for (const [name, value] of Object.entries(route.headers ?? {})) headers[name.toLowerCase()] = String(value);
  if (route.apiKey) {
    const key = KEY_HEADERS[route.api];
    headers[key.name] = key.value(route.apiKey);
  }
  return headers;
}

/**
 * The headers of the provider's answer that go back to the runtime: all but hop-by-hop ones, and, when the gateway
 * rewrote the body, its length and encoding.
 * @param {Record<string, string | string[] | undefined>} incoming  the answer's headers, names in lower case
 * @param {{rewritten: boolean}} options
 * @returns {Record<string, string | string[]>}
 */
export function downstreamHeaders(incoming, { rewritten }) {
  const named = namedByConnection(incoming);
  const headers = {};
  for (const [name, value] of Object.entries(incoming)) {
    if (value === undefined || HOP_BY_HOP.has(name) || named.has(name) || (rewritten && BODY_HEADERS.has(name))) continue;
    headers[name] = value;
  }
  return headers;
}

/**
 * The model a path names, as Gemini's API does (`/models/<model>:generateContent`); null when it names none.
 * @param {string} path
 * @returns {string | null}
 */
export function modelFromPath(path) {
  const match = /\/models\/([^/:?]+)/.exec(path);
  return match ? decodeURIComponent(match[1]) : null;
}

/**
 * Whether a content type is JSON (`application/json`, or any `+json` type).
 * @param {string | undefined} contentType
 * @returns {boolean}
 */
export function isJSONType(contentType) {
  const type = (contentType ?? "").split(";")[0].trim().toLowerCase();
  return type === "application/json" || type.endsWith("+json");
}

/**
 * Whether a content type is an event stream.
 * @param {string | undefined} contentType
 * @returns {boolean}
 */
export function isEventStream(contentType) {
  return (contentType ?? "").split(";")[0].trim().toLowerCase() === "text/event-stream";
}

/**
 * Whether the gateway parses a streamed answer and shows it to stream transforms: only OpenAI Chat Completions.
 * @param {string} api  the route's wire format
 * @param {string} path  the path below the route
 * @returns {boolean}
 */
export function parsesStream(api, path) {
  return api === "openai" && /\/chat\/completions\/?$/.test(path);
}

/**
 * Whether the gateway reads the usage of a streamed answer it passes on untouched: OpenAI's Responses streams, on a
 * route of OpenAI's protocols (Azure OpenAI's included), whose last event carries the response with its usage.
 * @param {string} api  the route's wire format
 * @param {string} path  the path below the route
 * @returns {boolean}
 */
export function readsStreamUsage(api, path) {
  return (api === "openai" || api === "other" || api === "azure") && /\/responses\/?$/.test(path);
}
