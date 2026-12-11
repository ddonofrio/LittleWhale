// The shapes the gateway's files share: routes, transforms, their context, a node's registration, and the summary
// of an exchange. This file holds only JSDoc type definitions; it exports nothing at run time.

/**
 * One provider a node may reach through the gateway.
 * @typedef {object} Route
 * @property {string} id  the provider's id; the second segment of the gateway path
 * @property {"openai" | "anthropic" | "google" | "azure" | "other"} api  the provider's wire format, which decides the key header
 * @property {string} baseURL  the provider's real base URL, `http:` or `https:`
 * @property {string} [apiKey]  the provider's key; none is sent when absent
 * @property {Record<string, string>} [headers]  headers added to every request of this route
 */

/**
 * What one exchange's transforms are told; the same object for the request and its answer.
 * @typedef {object} TransformContext
 * @property {string} node
 * @property {string} route  the route's id
 * @property {string} api  the route's wire format
 * @property {string} path  the path below the route, such as `/chat/completions`
 * @property {string} method
 * @property {string | null} model  the body's `model`, or the model a Gemini-style path names
 * @property {string | null} session
 * @property {number | null} turn
 * @property {number | null} step
 * @property {string | null} purpose
 * @property {Record<string, unknown>} fields  what features set for this one request
 * @property {AbortSignal} signal  aborted when the exchange ends early
 * @property {(text: string) => void} note  adds a sentence for the user to the summary's `notes`, once per text
 * @property {readonly string[]} keys  the node's provider keys, not enumerable: for a transform that masks them in what a model reads
 */

/**
 * The part of a transform that edits one streamed answer.
 * @typedef {object} StreamStage
 * @property {(payload: any) => any} [chunk]  gets each parsed `data:` object; returns it, another, an array, or null to hold it back
 * @property {() => any} [end]  called when the provider is done; returns payloads to send before the stream closes
 */

/**
 * A change a feature makes to a node's model requests or their answers.
 * @typedef {object} Transform
 * @property {string} id
 * @property {(context: TransformContext) => boolean} [applies]  default: always
 * @property {(body: any, context: TransformContext) => any} [request]  edits the parsed JSON body; may be async
 * @property {(body: any, context: TransformContext) => any} [response]  edits a successful answer that is one JSON document; may be async
 * @property {(context: TransformContext) => StreamStage | null} [stream]  called once per parsed streamed answer
 */

/**
 * What a node registers with the gateway.
 * @typedef {object} Registration
 * @property {string} node  the node's id, unique among the nodes open at the gateway
 * @property {Route[]} routes
 * @property {Transform[]} [transforms]
 * @property {number | null} [firstByteTimeoutMs]  longest wait for the first byte of an answer; null: no limit
 * @property {number | null} [idleTimeoutMs]  longest silence inside an answer once it started; null: no limit
 */

/**
 * The summary of one exchange, given to `request` listeners when it ends.
 * @typedef {object} Summary
 * @property {string} node
 * @property {string} route
 * @property {string} path
 * @property {string | null} model
 * @property {string | null} session
 * @property {number | null} turn
 * @property {number | null} step
 * @property {string | null} purpose
 * @property {Record<string, unknown>} fields  the fields features set for this request (`x-littlewhale-request`), such as the cost-accounting feature's id that matches a request with its summary
 * @property {number} status  the status the runtime got; 0 when it left before any
 * @property {number} ms  how long the exchange took
 * @property {boolean} stream  whether the answer was an event stream
 * @property {boolean} aborted  whether the runtime dropped the connection before the answer ended
 * @property {"first-byte" | "idle" | null} timeout  the time-out that ended the exchange, if one did
 * @property {boolean} closed  whether the exchange was ended because its node or the gateway closed
 * @property {object | null} usage  the provider's `usage` (or `usageMetadata`): from the last chunk carrying one, or the JSON answer
 * @property {string[]} malformedLabels  the label headers that could not be read
 * @property {{transform: string, phase: string, message: string}[]} transformErrors  the transforms that threw, and where
 * @property {string[]} notes  sentences transforms reported for the user, such as a request field they could not send
 */

/**
 * A node's access to the gateway.
 * @typedef {object} Access
 * @property {string} token
 * @property {(routeId: string) => string} baseURL
 * @property {(timeouts: {firstByteTimeoutMs?: number | null, idleTimeoutMs?: number | null}) => void} setTimeouts  replaces the
 *   node's time-outs; an exchange reads them as it goes
 * @property {(transforms: Transform[]) => void} setTransforms  replaces the node's transforms; requests already
 *   under way keep the ones they started with
 * @property {(type: "request", listener: (summary: Summary) => void) => () => void} on
 * @property {() => Promise<void>} close
 */

export {};
