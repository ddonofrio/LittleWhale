// The project's own servers as the browser asks about them: whether a loopback address is served, at this moment, by
// a command the run's agents started under the OS sandbox. A page of one is the project's own page, as a file of the
// environment is. Which ports those are comes from the os-sandbox feature (`serverPorts`), which knows it by the
// processes it launched; this file turns that into answers about addresses, and keeps the last one for the plain
// functions that cannot wait (request.mjs).
import { urlRefusal } from "../../features/network-egress/rule.mjs";
import { isLoopback } from "./request.mjs";

/**
 * The loopback host and port an http(s) URL names, or null.
 * @param {string} url
 * @returns {{ hostname: string, port: number } | null}
 */
export function loopbackOf(url) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (!["http:", "https:"].includes(parsed.protocol) || !isLoopback(parsed.hostname)) return null;
  return { hostname: parsed.hostname, port: Number(parsed.port || (parsed.protocol === "https:" ? 443 : 80)) };
}

/**
 * @typedef {object} ProjectServers
 * @property {(url: string) => Promise<boolean>} check  whether one of the run's servers serves this address now
 * @property {(url: string) => boolean} has  the same by the last reading
 * @property {() => Promise<void>} look  read the ports now
 * @property {() => string[]} running  the addresses of the servers of the last reading
 * @property {boolean} startable  whether a command can leave a server running after it ends, so that the model is told
 *   how to start one
 */

/**
 * @param {{ ports: () => Promise<Set<number>>, startable: boolean, blockedDomains?: string[] }} input  blockedDomains: network-egress's
 *   list, which closes this computer's names here too when it names them
 * @returns {ProjectServers}
 */
export function projectServers({ ports, startable, blockedDomains = [] }) {
  let last = new Set();
  const look = async () => {
    last = await ports();
  };
  const has = (url) => {
    const at = loopbackOf(url);
    return Boolean(at) && last.has(at.port) && urlRefusal(url, { allowed: [], blocked: blockedDomains }) === null;
  };
  return {
    startable,
    look,
    has,
    async check(url) {
      if (!loopbackOf(url)) return false;
      await look();
      return has(url);
    },
    running: () => [...last].sort((a, b) => a - b).map((port) => `http://127.0.0.1:${port}`),
  };
}
