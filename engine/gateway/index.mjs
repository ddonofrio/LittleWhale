// The gateway: one HTTP server on the loopback interface between every node's runtime and its model providers. A
// node registers its routes and transforms and gets a token; the runtime is given gateway URLs that carry the token,
// and the gateway forwards each request with the provider's real key, so keys never enter the child process. This
// file keeps the nodes and routes each request to its node's exchange; exchange.mjs carries the exchange itself.
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import http from "node:http";
import https from "node:https";
import { closed, unknownNode, unknownRoute } from "./errors.mjs";
import { openExchange } from "./exchange.mjs";
import { APIS, parseGatewayPath } from "./forwarding.mjs";
import { probe, PROBE_PATH } from "./probe.mjs";

/** @typedef {import("./types.mjs").Access} Access */
/** @typedef {import("./types.mjs").Registration} Registration */
/** @typedef {import("./types.mjs").Route} Route */

/** Random bytes in a node's token: 192 bits, more than any guess can reach. */
const TOKEN_BYTES = 24;

/** Answers a request with one of the gateway's own errors. */
function answer(response, error) {
  response.writeHead(error.status, { "content-type": "application/json" });
  response.end(JSON.stringify(error.body));
}

/** A time-out option checked: null when absent. */
function timeoutOption(name, value) {
  if (value === undefined || value === null) return null;
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    throw new Error(`${name} must be null or a positive number of milliseconds; got ${JSON.stringify(value)}.`);
  }
  return value;
}

/** A node's routes checked and copied, by id. */
function routesOf(node, routes) {
  if (!Array.isArray(routes)) throw new Error(`The routes of node "${node}" must be an array.`);
  const byId = new Map();
  for (const route of routes) {
    if (typeof route?.id !== "string" || !route.id) throw new Error(`A route of node "${node}" has no id; give each route a non-empty string id.`);
    if (byId.has(route.id)) throw new Error(`The route "${route.id}" is given twice for node "${node}"; give each provider one route.`);
    if (!APIS.includes(route.api)) throw new Error(`The route "${route.id}" has wire format "${route.api}"; use one of ${APIS.join(", ")}.`);
    let url = null;
    try {
      url = new URL(route.baseURL);
    } catch {
      // Reported below with the other bad base URLs.
    }
    if (!url || (url.protocol !== "http:" && url.protocol !== "https:")) {
      throw new Error(`The route "${route.id}" has base URL ${JSON.stringify(route.baseURL)}, which is not an http or https URL.`);
    }
    byId.set(route.id, { id: route.id, api: route.api, baseURL: route.baseURL, apiKey: route.apiKey || undefined, headers: { ...(route.headers ?? {}) } });
  }
  return byId;
}

/**
 * Starts the gateway on a free port of 127.0.0.1.
 * @param {{log?: (level: string, message: string, detail?: unknown) => void}} [options]  `log` gets the gateway's diagnostics
 * @returns {Promise<{url: string, register: (registration: Registration) => Access, close: () => Promise<void>}>}
 */
export async function startGateway({ log } = {}) {
  const say = (level, message, detail) => {
    try {
      log?.(level, message, detail);
    } catch {
      // A logger that throws must not break an exchange.
    }
  };
  /** Open nodes by token. */
  const nodes = new Map();
  const agents = { http: new http.Agent({ keepAlive: true }), https: new https.Agent({ keepAlive: true }) };
  let closing = null;

  // requestTimeout 0: a body piped to a slow provider may take longer than Node's default five minutes to read.
  const server = http.createServer({ requestTimeout: 0 }, (request, response) => {
    response.on("error", () => {});
    if (closing) return answer(response, closed());
    const target = parseGatewayPath(request.url ?? "");
    const entry = target ? nodes.get(target.token) : undefined;
    if (!entry) return answer(response, unknownNode());
    const route = entry.routes.get(target.routeId);
    if (!route) return answer(response, unknownRoute(target.routeId, [...entry.routes.keys()]));
    if (target.rest === PROBE_PATH) {
      // The runtime asks whether the provider answers at all; nothing is forwarded.
      request.resume();
      probe(route.baseURL).then((result) => {
        response.writeHead(200, { "content-type": "application/json" });
        response.end(JSON.stringify(result));
      });
      return;
    }
    const exchange = openExchange({ request, response, node: entry, route, target, agents, log: say });
    entry.exchanges.add(exchange);
    exchange.done.then((summary) => {
      entry.exchanges.delete(exchange);
      for (const listener of [...entry.listeners]) {
        try {
          listener(summary);
        } catch (error) {
          say("warn", `A request listener of node "${entry.name}" threw.`, { error });
        }
      }
    });
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const url = `http://127.0.0.1:${server.address().port}`;

  /** Forgets a node and ends its exchanges in flight; resolves when they have ended. */
  async function closeNode(token) {
    const entry = nodes.get(token);
    if (!entry) return;
    nodes.delete(token);
    const pending = [...entry.exchanges];
    for (const exchange of pending) exchange.close();
    await Promise.all(pending.map((exchange) => exchange.done));
  }

  return {
    url,

    /**
     * Opens a node at the gateway.
     * @param {Registration} registration
     * @returns {Access}
     */
    register({ node, routes, transforms = [], firstByteTimeoutMs = null, idleTimeoutMs = null }) {
      if (closing) throw new Error("The gateway is closed; start a new one to register nodes.");
      if (typeof node !== "string" || !node) throw new Error("The gateway needs a node id: a non-empty string.");
      if ([...nodes.values()].some((entry) => entry.name === node)) {
        throw new Error(`The node "${node}" is already registered at the gateway; close its access before registering it again.`);
      }
      if (!Array.isArray(transforms) || transforms.some((transform) => typeof transform?.id !== "string")) {
        throw new Error(`The transforms of node "${node}" must be an array of objects, each with a string id.`);
      }
      const token = randomBytes(TOKEN_BYTES).toString("base64url");
      const entry = {
        name: node,
        routes: routesOf(node, routes),
        transforms: [...transforms],
        firstByteTimeoutMs: timeoutOption("firstByteTimeoutMs", firstByteTimeoutMs),
        idleTimeoutMs: timeoutOption("idleTimeoutMs", idleTimeoutMs),
        exchanges: new Set(),
        listeners: new Set(),
      };
      nodes.set(token, entry);
      return {
        token,
        baseURL(routeId) {
          if (!entry.routes.has(routeId)) throw new Error(`The node "${node}" has no route "${routeId}"; register it with that route first.`);
          return `${url}/${token}/${encodeURIComponent(routeId)}`;
        },
        setTimeouts({ firstByteTimeoutMs = null, idleTimeoutMs = null } = {}) {
          entry.firstByteTimeoutMs = timeoutOption("firstByteTimeoutMs", firstByteTimeoutMs);
          entry.idleTimeoutMs = timeoutOption("idleTimeoutMs", idleTimeoutMs);
        },
        setTransforms(list) {
          if (!Array.isArray(list) || list.some((transform) => typeof transform?.id !== "string")) {
            throw new Error(`The transforms of node "${node}" must be an array of objects, each with a string id.`);
          }
          entry.transforms = [...list];
        },
        on(type, listener) {
          if (type !== "request") throw new Error(`The gateway has no event "${type}"; listen to "request".`);
          entry.listeners.add(listener);
          return () => entry.listeners.delete(listener);
        },
        close: () => closeNode(token),
      };
    },

    /** Ends every exchange in flight, forgets every node, and stops listening. Safe to call twice. */
    close() {
      closing ??= (async () => {
        await Promise.all([...nodes.keys()].map(closeNode));
        const stopped = new Promise((resolve) => server.close(() => resolve()));
        server.closeAllConnections();
        await stopped;
        agents.http.destroy();
        agents.https.destroy();
      })();
      return closing;
    },
  };
}
