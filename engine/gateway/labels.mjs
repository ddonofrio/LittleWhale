// The labels the runtime puts on each model request (engine/runtime/headers.mjs writes them), read from the
// request's headers into the fields of the transform context. A label that cannot be read is left out and named,
// so the exchange goes on without it. This file does not filter headers; forwarding.mjs drops every
// `x-littlewhale-*` header before the request leaves.

/** The label headers, in the order their problems are reported. */
export const LABEL_HEADERS = ["x-littlewhale-session", "x-littlewhale-turn", "x-littlewhale-step", "x-littlewhale-purpose", "x-littlewhale-request"];

/**
 * What the labels of one request say.
 * @typedef {object} Labels
 * @property {string | null} session  the session id of the agent that made the request
 * @property {number | null} turn  the turn of that agent, a whole number
 * @property {number | null} step  the step inside the turn, a whole number
 * @property {string | null} purpose  why the request was made, such as `"compaction"`
 * @property {Record<string, unknown>} fields  what features set for this one request through `littlewhale.request`
 * @property {string[]} malformed  the label headers that were present but could not be read
 */

/** A header's single value; undefined when absent, null when repeated. */
function single(value) {
  if (value === undefined) return undefined;
  return typeof value === "string" ? value : null;
}

/** A non-empty text, or null. */
function text(value) {
  return typeof value === "string" && value !== "" ? value : null;
}

/** A whole number written in decimal, or null. */
function whole(value) {
  return typeof value === "string" && /^\d{1,15}$/.test(value) ? Number(value) : null;
}

/** The object a base64url-encoded JSON text holds, or null. */
function object(value) {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]*={0,2}$/.test(value)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(value, "base64url").toString("utf8"));
    return parsed !== null && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * The labels of a request, read from its headers.
 * @param {Record<string, string | string[] | undefined>} headers  a request's headers, names in lower case
 * @returns {Labels}
 */
export function readLabels(headers) {
  const [session, turn, step, purpose, request] = LABEL_HEADERS.map((name) => single(headers[name]));
  const read = [text(session), whole(turn), whole(step), text(purpose), object(request)];
  const malformed = LABEL_HEADERS.filter((name, index) => [session, turn, step, purpose, request][index] !== undefined && read[index] === null);
  return { session: read[0], turn: read[1], step: read[2], purpose: read[3], fields: read[4] ?? {}, malformed };
}
