// The reachability probe: whether a route's provider accepts a TCP connection at the host and port of its base URL.
// The runtime cannot ask this itself, since it knows only the gateway's address; it asks the gateway at a route's
// probe path (`PROBE_PATH`). Only the configured base URL is ever contacted, never a public host as a fallback.
import { connect } from "node:net";

/** The path below a route that answers the probe instead of being forwarded. No provider path starts with a dot. */
export const PROBE_PATH = ".littlewhale/probe";

/** Longest wait for the provider to accept the connection, in milliseconds: Kilo Code's `PROBE` (5 s). */
export const PROBE_TIMEOUT_MS = 5_000;

/**
 * The host and port a base URL connects to.
 * @param {string} baseURL
 * @returns {{ host: string, port: number }}
 */
export function probeTarget(baseURL) {
  const url = new URL(baseURL);
  const port = url.port ? Number(url.port) : url.protocol === "https:" ? 443 : 80;
  return { host: url.hostname.replace(/^\[|\]$/g, ""), port };
}

/**
 * Whether the provider at a base URL accepts a TCP connection within the time-out.
 * @param {string} baseURL
 * @param {number} [timeoutMs]
 * @returns {Promise<{ reachable: boolean, reason: string | null }>}
 */
export function probe(baseURL, timeoutMs = PROBE_TIMEOUT_MS) {
  const { host, port } = probeTarget(baseURL);
  return new Promise((resolve) => {
    const socket = connect({ host, port });
    const done = (reachable, reason = null) => {
      clearTimeout(timer);
      socket.destroy();
      resolve({ reachable, reason });
    };
    const timer = setTimeout(() => done(false, "timeout"), timeoutMs);
    socket.once("connect", () => done(true));
    socket.once("error", (error) => done(false, error.code ?? error.message));
  });
}
