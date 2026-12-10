// The offline-wait rule, as plain functions: which failures mean the provider may be offline, the address that
// probes a provider through the gateway, and how long to wait. plugin.mjs waits.
//
// The poll interval is Kilo Code's, packages/opencode/src/session/network.ts (POLL), commit
// 7c44bcc13dec1b7e04470da33e66284eaa30c6f9, MIT.
import { PROBE_PATH } from "../../gateway/probe.mjs";

/** How often an offline provider is probed again (Kilo Code's POLL, 3 s). */
export const POLL_MS = 3_000;

/** Failures that say the provider's host could not be reached: the gateway's own, and the network's. */
export const UNREACHABLE = /could not be reached|ECONNREFUSED|ECONNRESET|ENOTFOUND|EHOSTUNREACH|ENETUNREACH|EAI_AGAIN|fetch failed|socket hang up|connection (?:refused|error|lost)/i;

/**
 * Whether a failure may mean the provider is offline.
 * @param {{ message?: string }} failure
 * @returns {boolean}
 */
export function mayBeOffline(failure = {}) {
  return UNREACHABLE.test(String(failure.message ?? ""));
}

/**
 * The address that probes a provider through the gateway.
 * @param {string} gatewayURL  the gateway's URL for the provider
 * @returns {string}
 */
export function probeURL(gatewayURL) {
  return `${gatewayURL.replace(/\/+$/, "")}/${PROBE_PATH}`;
}

/**
 * The longest wait, in milliseconds, from the option in minutes: 0 is off, null is no limit.
 * @param {number | null} minutes
 * @returns {number | null}
 */
export function waitMs(minutes) {
  return minutes === null ? null : minutes * 60_000;
}

/** The notices the client gets. */
export const offlineText = (model) => `The provider of ${model} cannot be reached. Waiting for it to come back.`;
export const restoredText = (model) => `The provider of ${model} is back; the request is sent again.`;
export const expiredText = (minutes) => `The provider stayed unreachable for ${minutes} min, so the turn ended.`;
