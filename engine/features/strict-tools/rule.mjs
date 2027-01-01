// The strict-tools rules, as plain functions: which tools of a request are declared strict, which requests of a
// run carry them, and what a refused request teaches about a model. plugin.mjs and transforms.mjs apply them.

/** The prefix of a tool of an MCP server, whose schema that server writes (features/mcp). */
export const MCP_PREFIX = "mcp__";

/** Sent once per route and model, when its server refused strict tools and answered the same request without them. */
export const REFUSED_NOTICE = "The provider refused the tools declared strict and answered without it, so this model's tools are no longer declared strict in this run.";

/**
 * Whether a tool is declared strict: one LittleWhale describes itself. A tool of an MCP server is left as it is,
 * since one schema a strict server cannot hold has the whole request refused.
 * @param {string} name
 * @returns {boolean}
 */
export function declaredStrict(name) {
  return typeof name === "string" && name !== "" && !name.startsWith(MCP_PREFIX);
}

/**
 * Whether a list of tools, as the runtime or the wire names them, holds one that is declared strict.
 * @param {unknown} tools
 * @returns {boolean}
 */
export function hasStrictTools(tools) {
  return Array.isArray(tools) && tools.some((tool) => declaredStrict(tool?.function?.name ?? tool?.name));
}

/**
 * A Chat Completions body with `strict: true` on each function LittleWhale describes itself. A function that
 * already says whether it is strict keeps what it says.
 * @param {Record<string, unknown>} body
 * @returns {Record<string, unknown>}
 */
export function withStrictTools(body) {
  if (!Array.isArray(body.tools)) return body;
  for (const tool of body.tools) {
    const declared = tool?.function;
    if (tool?.type === "function" && declared && typeof declared === "object" && declaredStrict(declared.name) && !("strict" in declared)) declared.strict = true;
  }
  return body;
}

/**
 * Whether a failed request was refused as a bad request, the answer of a server that does not take a field or a
 * schema.
 * @param {{ status?: number, message?: string }} failure
 * @returns {boolean}
 */
export function isBadRequest(failure = {}) {
  return failure.status === 400 || /^(?:HTTP\s+)?400\b/.test(String(failure.message ?? ""));
}

/**
 * What a route and model is known to take: nothing yet (`null`, so its tools are strict), a try without strict
 * that one session is making for one step (`trying`), or no strict tools (`off`). A request made beside an agent's loop
 * is a session of its own here, named by `sideSession`, with one step.
 * @typedef {null | { state: "trying", session: string, at: string } | { state: "off" }} Learned
 */

/**
 * The name a request made beside an agent's loop (runtime/side-request.mjs) has in `Learned`, apart from that of the
 * agent's session, whose requests are judged on their own.
 * @param {string} id  the side request's id
 * @returns {string}
 */
export function sideSession(id) {
  return `side:${id}`;
}

/**
 * Whether the next request to a model declares its tools strict.
 * @param {Learned} learned
 * @returns {boolean}
 */
export function sendsStrict(learned) {
  return learned === null || learned === undefined;
}

/**
 * What a refused request does to what is known of its model.
 * @param {Learned} learned
 * @param {{ session: string, at: string, strict: boolean, badRequest: boolean }} request  the session and step
 *   (`turn:step`) of the refused request, whether its tools were declared strict, and whether it was a 400
 * @returns {{ learned: Learned, retry: boolean }}  `retry`: send the step's request again at once
 */
export function afterFailure(learned, { session, at, strict, badRequest }) {
  if (!badRequest) return { learned: learned ?? null, retry: false };
  // The first refusal of a strict request: the same request is tried without strict.
  if (sendsStrict(learned) && strict) return { learned: { state: "trying", session, at }, retry: true };
  // The try was refused too, so strict was not the reason.
  if (learned?.state === "trying" && learned.session === session) return { learned: null, retry: false };
  return { learned: learned ?? null, retry: false };
}

/**
 * What an answered request does to what is known of its model: the try without strict was answered, so the
 * server refuses strict tools.
 * @param {Learned} learned
 * @param {string} session  the session whose request was answered
 * @returns {{ learned: Learned, refused: boolean }}  `refused`: the model was just learned not to take strict tools
 */
export function afterAnswer(learned, session) {
  if (learned?.state === "trying" && learned.session === session) return { learned: { state: "off" }, refused: true };
  return { learned: learned ?? null, refused: false };
}

/**
 * What the end of a side request that got no answer does to what is known of its model: nobody will send its try
 * again, so the try taught nothing.
 * @param {Learned} learned
 * @param {string} session  the side request, as `sideSession` names it
 * @returns {Learned}
 */
export function afterGivenUp(learned, session) {
  return learned?.state === "trying" && learned.session === session ? null : (learned ?? null);
}
