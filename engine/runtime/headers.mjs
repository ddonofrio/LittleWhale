// Labels every model request with who made it and why, as `x-littlewhale-*` headers the gateway reads and drops
// (gateway/labels.mjs): the session, its turn and step, the request's purpose, and the fields features set for
// that session's next request through `littlewhale.request`, which are cleared once sent. The headers waterfall
// does not carry the turn and step, so this plugin follows each session's `step/start` events.

/** Cordis plugin name. */
export const name = "littlewhale-headers";

/** The bridge service, whose request fields this plugin sends. */
export const inject = ["littlewhale"];

/**
 * The label headers of one request.
 * @param {{ session?: string, turn?: number, step?: number, purpose?: string, fields?: Record<string, unknown> }} label
 * @returns {Record<string, string>}
 */
export function labelHeaders({ session, turn, step, purpose, fields }) {
  const headers = {};
  if (session) headers["x-littlewhale-session"] = session;
  if (Number.isInteger(turn)) headers["x-littlewhale-turn"] = String(turn);
  if (Number.isInteger(step)) headers["x-littlewhale-step"] = String(step);
  if (purpose) headers["x-littlewhale-purpose"] = purpose;
  if (fields && Object.keys(fields).length) headers["x-littlewhale-request"] = Buffer.from(JSON.stringify(fields)).toString("base64url");
  return headers;
}

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 */
export function apply(ctx) {
  /** The turn and step each session is in, by session id. */
  const positions = new Map();
  ctx.on("session/event", (session, event) => {
    if (event?.type === "step/start") positions.set(String(session.id), { turn: event.data.turn, step: event.data.step });
  });
  ctx.on("session/disposed", (session) => {
    positions.delete(String(session?.id));
  });
  ctx.on("llm-pi-ai/request-headers", (request, headers, next) => {
    const session = request.sessionId === undefined ? undefined : String(request.sessionId);
    const position = session ? positions.get(session) : undefined;
    const fields = session ? ctx.littlewhale.takeRequestFields(session) : undefined;
    const labels = labelHeaders({ session, turn: position?.turn, step: position?.step, purpose: request.purpose, fields });
    for (const [key, value] of Object.entries(labels)) headers.set(key, value);
    return next();
  });
}
