// The offline-wait rule, as plain functions: which failures mean the provider is away, the address that probes a
// provider through the gateway, how long to wait, and how often to send the request again. plugin.mjs waits.
//
// A provider is away in two ways. Its host cannot be reached: a probe of the host says when it is back. Or its host
// answers that it is not serving now (stopping, starting, loading its model, with no model loaded, with its model
// server lost, or a gateway saying the server behind it is not there): the host already answers, so only the request
// itself proves that it serves again. A provider that serves but is busy (rate limits, overloaded) is not away.
//
// The poll interval is Kilo Code's, packages/opencode/src/session/network.ts (POLL), commit
// 7c44bcc13dec1b7e04470da33e66284eaa30c6f9, MIT.
import { PROBE_PATH } from "../../gateway/probe.mjs";

/** How often an offline provider is probed again (Kilo Code's POLL, 3 s). */
export const POLL_MS = 3_000;

/** Failures that say the provider's host could not be reached: the gateway's own, and the network's. */
export const UNREACHABLE = /could not be reached|ECONNREFUSED|ECONNRESET|ENOTFOUND|EHOSTUNREACH|ENETUNREACH|EAI_AGAIN|fetch failed|socket hang up|connection (?:refused|error|lost)/i;

/** The longest time between two sends of a request to a host that answers that it is not serving, so that a remote
 * provider answering 503 for an hour is not asked every 3 s. */
export const MAX_RESEND_MS = 30_000;

/** The statuses of a gateway or a front whose server behind is not there: bad gateway, unavailable, gateway time-out. */
export const AWAY_STATUSES = [502, 503, 504];

/** The statuses of a provider that serves but is busy: too many requests, and Anthropic's overloaded. */
export const BUSY_STATUSES = [429, 529];

/** Words of a provider that serves but is busy; they win over an away status (OpenAI's and Ollama's 503s say so). */
export const BUSY = /overloaded|rate[-_ ]?limit|too many requests|at capacity|\bbusy\b|resource[-_ ]exhausted|quota/i;

/** The codes of the errors the gateway answers with itself (../../gateway/errors.mjs): its own time-outs and its
 * closing are not the provider's answer, and an unreachable host is the first way of being away, told by UNREACHABLE. */
export const GATEWAY_OWN = /\blittlewhale_[a-z_]+\b/;

/**
 * Words of a host that answers that it is not serving now. Checked against the wording of llama.cpp's server
 * ("Loading model"), LM Studio ("No models loaded"), and Unsloth Studio ("server is shutting down", "Lost connection
 * to the model server", "No model loaded", "A preview is loading a model", "still indexing its local models").
 */
export const NOT_SERVING_PATTERNS = [
  // Stopping or starting.
  /\bshutting down\b|\brestarting\b|\bstarting up\b|\bnot (?:yet )?ready\b/i,
  // Loading its model; a failure to load ("error loading model") is not a load in progress.
  /(?<!(?:error|failed|failure|unable to|could not|cannot) )\bloading (?:the |a )?model\b|\b(?:model is|is still) loading\b|\bstill (?:loading|indexing)\b/i,
  // With no model loaded.
  /\bno models? (?:is |are )?(?:currently )?loaded\b/i,
  // With its model server lost.
  /\blost connection to the model server\b|\bmodel server (?:is )?(?:not running|unavailable|down|stopped)\b/i,
];

/**
 * Whether a failure says the provider's host answers but is not serving now: one of AWAY_STATUSES or a message of
 * NOT_SERVING_PATTERNS, whatever its code, unless it says the provider is busy or the gateway answered it itself. The
 * retry rule classes these as
 * transient; this feature waits for them.
 * @param {{ status?: number, message?: string }} failure
 * @returns {boolean}
 */
export function notServing(failure = {}) {
  const message = String(failure.message ?? "");
  if (BUSY_STATUSES.includes(failure.status) || BUSY.test(message) || GATEWAY_OWN.test(message)) return false;
  return AWAY_STATUSES.includes(failure.status) || NOT_SERVING_PATTERNS.some((pattern) => pattern.test(message));
}

/**
 * How a failure says the provider is away: its host cannot be reached, its host answers that it is not serving now,
 * or neither.
 * @param {{ status?: number, message?: string }} failure
 * @returns {"unreachable" | "not-serving" | null}
 */
export function awayWay(failure = {}) {
  if (mayBeOffline(failure)) return "unreachable";
  return notServing(failure) ? "not-serving" : null;
}

/**
 * The wait before a request is sent again to a host that answers but does not serve, after `resends` sends of it in
 * this wait: the poll interval, then twice as long each time, up to MAX_RESEND_MS.
 * @param {number} resends
 * @returns {number}
 */
export function resendDelayMs(resends) {
  return Math.min(POLL_MS * 2 ** Math.min(resends, 30), MAX_RESEND_MS);
}

/**
 * Whether a failure says the provider's host may not be reachable.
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

/** The notice the client gets when a wait starts, by the way the provider is away. */
export const offlineText = (model, way) => way === "not-serving"
  ? `The provider of ${model} answers that it is not serving now. Waiting for it to serve again.`
  : `The provider of ${model} cannot be reached. Waiting for it to come back.`;
/** The notice the client gets when the provider answers again: a request went through, or failed for another reason. */
export const restoredText = (model) => `The provider of ${model} is back.`;
/** The notice the client gets when an agent's wait runs out, and the message of the OFFLINE error. */
export const expiredText = (minutes) => `The provider was away for ${minutes} min, so the turn ended.`;
/** The notice the client gets when the wait of a side request runs out, and the message of the failure it ends with. */
export const sideExpiredText = (minutes, who) => `The provider was away for ${minutes} min, so the request of ${who} was given up.`;
