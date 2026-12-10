// The egress proxy: an HTTP proxy on the loopback interface, the only way out for a sandboxed shell's programs when
// an agent's network is `public-only` or `allowlist`. It serves `CONNECT host:port` (HTTPS) and plain `http://`
// requests; it resolves each host itself, asks the rule (rule.mjs `proxyRefusal`) about every address, and dials
// exactly the addresses it checked, so DNS cannot change the answer between the check and the connection. A refused
// request gets `403` with the reason. It knows nothing of agents: one proxy serves one policy.
//
// Ported from Unsloth Studio (AGPL-3.0, commit 2453070), studio/backend/core/inference/sandbox_egress.py
// `EgressProxy`: the request handling, the reply text, the hop headers, and the limits.
import { lookup } from "node:dns/promises";
import { createServer, connect } from "node:net";
import { proxyRefusal } from "./rule.mjs";

/** Largest request head, in bytes (`_HEAD_LIMIT`). */
export const HEAD_LIMIT = 64 * 1024;

/** Longest wait for a request head, in milliseconds (`_HEAD_TIMEOUT_SECONDS`). */
export const HEAD_TIMEOUT_MS = 30_000;

/** Longest wait for a connection to the destination, in milliseconds (`_CONNECT_TIMEOUT_SECONDS`). */
export const CONNECT_TIMEOUT_MS = 15_000;

/** Longest silence on a connection, in milliseconds (`_IDLE_TIMEOUT_SECONDS`). */
export const IDLE_TIMEOUT_MS = 600_000;

/** Most connections at once (`_MAX_CONNECTIONS`, twice it as Studio accepts). */
export const MAX_CONNECTIONS = 128;

/** Request headers that concern only the hop to the proxy (`_HOP_HEADERS`). */
const HOP_HEADERS = new Set(["connection", "keep-alive", "proxy-connection", "proxy-authorization"]);

/**
 * A reply that ends the connection (`_reply`).
 * @param {string} status
 * @param {string} message
 * @returns {string}
 */
export function replyText(status, message) {
  const body = `LittleWhale sandbox: ${message}\n`;
  return `HTTP/1.1 ${status}\r\nContent-Type: text/plain\r\nConnection: close\r\nContent-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`;
}

/**
 * What a request head asks for.
 * @param {string} head
 * @returns {{ host: string, port: number, forward: string | null }}  forward: the head to send on for a plain HTTP request
 * @throws {Error} a sentence when the head is not one the proxy serves
 */
export function readHead(head) {
  const [requestLine, ...headers] = head.split("\r\n");
  const [method, target, version] = requestLine.split(" ");
  if (!method || !target || !version) throw new Error(`bad request line: ${requestLine}`);
  if (method.toUpperCase() === "CONNECT") {
    const url = new URL(`http://${target}`);
    if (!url.hostname || !url.port) throw new Error(`bad CONNECT target: ${target}`);
    return { host: url.hostname.replace(/^\[|\]$/g, ""), port: Number(url.port), forward: null };
  }
  let url;
  try {
    url = new URL(target);
  } catch {
    throw new Error(`only http:// URLs and CONNECT are proxied: ${target}`);
  }
  if (url.protocol !== "http:" || !url.hostname) throw new Error(`only http:// URLs and CONNECT are proxied: ${target}`);
  const kept = headers.filter((line) => line && !HOP_HEADERS.has(line.split(":", 1)[0].trim().toLowerCase()));
  const forward = [`${method} ${url.pathname || "/"}${url.search} ${version}`, ...kept, "Connection: close", "", ""].join("\r\n");
  return { host: url.hostname.replace(/^\[|\]$/g, ""), port: Number(url.port || 80), forward };
}

/**
 * Start a proxy for one policy.
 * @param {{ mode: string, allowedHosts: string[], resolve?: (host: string) => Promise<string[]>, onRefused?: (host: string, reason: string) => void }} policy
 * @returns {Promise<{ port: number, url: string, close: () => Promise<void> }>}
 */
export async function startProxy({ mode, allowedHosts, resolve = defaultResolve, onRefused = () => {} }) {
  const sockets = new Set();
  const server = createServer((client) => {
    if (sockets.size >= MAX_CONNECTIONS) return client.destroy();
    sockets.add(client);
    client.on("close", () => sockets.delete(client));
    client.on("error", () => {});
    client.setTimeout(HEAD_TIMEOUT_MS, () => client.destroy());
    let buffer = Buffer.alloc(0);
    const onData = async (chunk) => {
      buffer = Buffer.concat([buffer, chunk]);
      const end = buffer.indexOf("\r\n\r\n");
      if (end < 0) {
        if (buffer.length > HEAD_LIMIT) client.end(replyText("400 Bad Request", "request head too large"));
        return;
      }
      client.off("data", onData);
      client.pause();
      const rest = buffer.subarray(end + 4);
      let request;
      try {
        request = readHead(buffer.subarray(0, end).toString("latin1"));
      } catch (error) {
        client.end(replyText("400 Bad Request", error.message));
        return;
      }
      let addresses;
      try {
        addresses = await resolve(request.host);
      } catch (error) {
        client.end(replyText("502 Bad Gateway", `could not resolve ${request.host}: ${error?.code ?? error?.message ?? error}`));
        return;
      }
      const refusal = proxyRefusal({ host: request.host, addresses, mode, allowedHosts });
      if (refusal) {
        onRefused(request.host, refusal);
        client.end(replyText("403 Forbidden", `refused: ${refusal}`));
        return;
      }
      let upstream;
      try {
        upstream = await dial(addresses, request.port);
      } catch (error) {
        if (!client.destroyed) client.end(replyText("502 Bad Gateway", String(error?.code ?? error?.message ?? error)));
        return;
      }
      sockets.add(upstream);
      upstream.on("close", () => sockets.delete(upstream));
      upstream.on("error", () => client.destroy());
      upstream.setTimeout(IDLE_TIMEOUT_MS, () => upstream.destroy());
      client.setTimeout(IDLE_TIMEOUT_MS, () => client.destroy());
      if (request.forward === null) client.write("HTTP/1.1 200 Connection established\r\n\r\n");
      else upstream.write(request.forward);
      if (rest.length) upstream.write(rest);
      client.pipe(upstream);
      upstream.pipe(client);
      client.resume();
    };
    client.on("data", onData);
  });
  await new Promise((done, fail) => {
    server.once("error", fail);
    server.listen(0, "127.0.0.1", done);
  });
  const { port } = server.address();
  return {
    port,
    url: `http://127.0.0.1:${port}`,
    close: () =>
      new Promise((done) => {
        for (const socket of sockets) socket.destroy();
        server.close(() => done());
      }),
  };
}

/**
 * A connection to the first of the checked addresses that answers, each tried in turn (`_dial`).
 * @param {string[]} addresses
 * @param {number} port
 * @returns {Promise<import("node:net").Socket>}
 */
async function dial(addresses, port) {
  let last = new Error("no address");
  for (const address of addresses) {
    try {
      return await new Promise((done, fail) => {
        const socket = connect({ host: address, port });
        socket.setTimeout(CONNECT_TIMEOUT_MS, () => socket.destroy(Object.assign(new Error("connect timed out"), { code: "ETIMEDOUT" })));
        socket.once("connect", () => {
          socket.setTimeout(0);
          socket.off("error", fail);
          done(socket);
        });
        socket.once("error", fail);
      });
    } catch (error) {
      last = error;
    }
  }
  throw last;
}

/** Every address a host resolves to. */
async function defaultResolve(host) {
  const found = await lookup(host, { all: true });
  return found.map((entry) => entry.address);
}
