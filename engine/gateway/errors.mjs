// The errors the gateway answers with itself, in OpenAI's error envelope so the runtime's adapter reads them as it
// reads a provider's. Each text may reach a model through the adapter, so it says what happened and what to do.
// Errors a provider answers with are not made here: they pass through untouched.

/**
 * OpenAI's error envelope.
 * @param {string} message
 * @param {string} type
 * @param {string} code
 * @returns {{error: {message: string, type: string, code: string}}}
 */
export function envelope(message, type, code) {
  return { error: { message, type, code } };
}

/**
 * An error the gateway answers with: its HTTP status and its envelope.
 * @typedef {{status: number, body: ReturnType<typeof envelope>}} GatewayError
 */

/**
 * Sent when a request's token names no open node: the node was closed, or the address is wrong.
 * @returns {GatewayError}
 */
export function unknownNode() {
  return {
    status: 401,
    body: envelope("This gateway address belongs to no open node. The node was closed or the address is wrong; open the node again to get a new address.", "authentication_error", "littlewhale_unknown_node"),
  };
}

/**
 * Sent when a node has no route of the id its request names.
 * @param {string} routeId
 * @param {string[]} known  the node's route ids
 * @returns {GatewayError}
 */
export function unknownRoute(routeId, known) {
  const list = known.length ? known.map((id) => `"${id}"`).join(", ") : "none";
  return {
    status: 404,
    body: envelope(`This node has no provider "${routeId}" at the gateway. Its providers are: ${list}.`, "invalid_request_error", "littlewhale_unknown_route"),
  };
}

/**
 * Sent when the provider could not be reached, or broke the connection before answering.
 * @param {string} origin  the provider's scheme, host, and port
 * @param {string} reason  the network error's code or message
 * @returns {GatewayError}
 */
export function unreachable(origin, reason) {
  return {
    status: 502,
    body: envelope(`The provider at ${origin} could not be reached (${reason}). Check that its base URL is right and that it is online, then try again.`, "upstream_unreachable", "littlewhale_upstream_unreachable"),
  };
}

/**
 * Sent when the provider did not start its answer within the first-byte time-out.
 * @param {number} ms
 * @returns {GatewayError}
 */
export function firstByteTimeout(ms) {
  return {
    status: 504,
    body: envelope(`The provider did not start answering within ${ms} ms, so the gateway gave up on this request. Try again.`, "timeout_error", "littlewhale_timeout"),
  };
}

/**
 * Sent when the provider's answer stopped for longer than the idle time-out.
 * @param {number} ms
 * @returns {GatewayError}
 */
export function idleTimeout(ms) {
  return {
    status: 504,
    body: envelope(`The provider's answer stopped for more than ${ms} ms, so the gateway ended it. Try again.`, "timeout_error", "littlewhale_timeout"),
  };
}

/**
 * Sent to requests in flight when their node or the whole gateway closes.
 * @returns {GatewayError}
 */
export function closed() {
  return {
    status: 503,
    body: envelope("The gateway closed this request because its node was closed.", "gateway_closed", "littlewhale_closed"),
  };
}
