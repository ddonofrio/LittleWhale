// Sends one request to the server under test. node:http and not fetch: fetch gives up after five minutes without an
// answer, and a prompt read token by token takes longer.

import { request as http } from "node:http";
import { request as https } from "node:https";

const HOP_BY_HOP = ["connection", "keep-alive", "proxy-authenticate", "proxy-authorization", "proxy-connection", "te", "trailer", "transfer-encoding", "upgrade"];

/** Headers that may be handed on: those of one connection, and the `more` named, are left out. */
export function handedOn(headers, more = []) {
  return Object.fromEntries(Object.entries(headers).filter(([name]) => !HOP_BY_HOP.includes(name) && !more.includes(name)));
}

/** The base URL without a final slash. Throws when it is not an http or https URL. */
export function baseOf(text) {
  const url = new URL(text);
  if (!["http:", "https:"].includes(url.protocol)) throw new Error(`Give an http or https URL, not ${text}`);
  return url.href.replace(/\/+$/, "");
}

/**
 * Starts a request on a connection of its own, with no compression, so that the bytes on disk are the reply's text.
 * @returns {{request: import("node:http").ClientRequest, response: Promise<import("node:http").IncomingMessage>}}
 */
export function send(url, { method, headers = {}, body }) {
  const start = url.startsWith("https:") ? https : http;
  const length = body?.length ? { "content-length": body.length } : {};
  const request = start(url, { method, agent: false, headers: { ...headers, "accept-encoding": "identity", ...length } });
  const response = new Promise((resolve, reject) => request.on("response", resolve).on("error", reject));
  request.end(body);
  return { request, response };
}
