// The shapes the scripted model's files share: steps, the requests it records, and the options it starts with.
// This file holds only JSDoc type definitions; it exports nothing at run time.

/**
 * A tool call one answer makes. `arguments` is the exact text sent on the wire.
 * @typedef {object} ToolCall
 * @property {string | undefined} id  the call's id; the server makes one up when it is undefined
 * @property {string} name
 * @property {string} arguments
 */

/**
 * What a step that answers may set, shared by `say`, `call`, `calls`, and `callRaw`.
 * @typedef {object} AnswerOptions
 * @property {string} [reasoning]  sent as `reasoning_content` deltas before the text
 * @property {"stop" | "length" | "content_filter" | "tool_calls" | string} [finish]  the finish reason
 * @property {{prompt_tokens?: number, completion_tokens?: number} | false} [usage]  overrides the estimated usage; other fields, such as
 *   `prompt_tokens_details` or a provider's `cost`, are sent as given; `false` sends no usage
 * @property {number} [chunkSize]  characters per delta; the whole text in one delta when not set
 * @property {number} [delayMs]  milliseconds between two chunks
 * @property {(request: object) => Promise<unknown>} [until]  called with the recorded request when the step is chosen;
 *   the answer starts once the promise it returns resolves, so a test can hold an answer until an event it waits for
 */

/**
 * A step that answers with a message: text, reasoning, tool calls.
 * @typedef {object} AnswerStep
 * @property {"answer"} kind
 * @property {string} reasoning
 * @property {string} text
 * @property {ToolCall[]} toolCalls
 * @property {string} finish
 * @property {{prompt_tokens?: number, completion_tokens?: number} | null} usage
 * @property {number | null} chunkSize
 * @property {number} delayMs
 */

/**
 * A step that sends exact SSE payloads: an object is sent as JSON, a string as it is.
 * @typedef {object} RawStep
 * @property {"raw"} kind
 * @property {(object | string)[]} payloads
 * @property {number} delayMs
 */

/**
 * A step that answers with an HTTP error in OpenAI's error envelope. `message` may be a function of the request's
 * context, so an overflow can name the request's own token count.
 * @typedef {object} FailStep
 * @property {"fail"} kind
 * @property {number} status
 * @property {string | null} code
 * @property {string | ((context: RenderContext) => string)} message
 * @property {string} type
 * @property {number | null} retryAfter  seconds, sent as `Retry-After`
 */

/**
 * A step that sends the first `afterChunks` chunks of `from`, then keeps the stream open (`hang`) or drops the
 * connection (`disconnect`).
 * @typedef {object} StallStep
 * @property {"hang" | "disconnect"} kind
 * @property {number} afterChunks
 * @property {AnswerStep} from
 */

/**
 * A step that ends the stream at once with no content.
 * @typedef {object} EmptyStep
 * @property {"empty"} kind
 */

/**
 * What the model answers to one request, or a function that decides it from the request.
 * @typedef {AnswerStep | RawStep | FailStep | StallStep | EmptyStep | ((request: RecordedRequest) => Step)} Step
 */

/**
 * What rendering a step needs to know about its request.
 * @typedef {object} RenderContext
 * @property {number} number  the request's number, from 1, which makes ids unique
 * @property {string} model  the model id the request named
 * @property {number} created  Unix seconds
 * @property {number} promptTokens  the request's estimated prompt tokens
 * @property {number | null} contextWindow  the model's context window, when the script gives one
 */

/**
 * A request the server received.
 * @typedef {object} RecordedRequest
 * @property {number} at  milliseconds since the epoch when it arrived
 * @property {string} method
 * @property {string} path
 * @property {string | null} model  the body's `model`, when it has one
 * @property {string | null} authorization  the `Authorization` header
 * @property {any} body  the parsed JSON body, or the body's text when it is not JSON, or null
 * @property {Step | null} step  the step that answered; null when none did
 * @property {boolean} aborted  whether the client went away before the answer ended
 */

/**
 * One scripted model.
 * @typedef {object} ModelScript
 * @property {number} [contextWindow]
 * @property {number} [maxOutput]
 * @property {string[]} [input]  what the model takes, such as text and image
 * @property {Step[]} [script]
 */

/**
 * A route: answers any request it matches, without consuming a queue.
 * @typedef {object} Route
 * @property {(request: RecordedRequest) => boolean} match
 * @property {Step} respond
 */

/**
 * The answer a custom endpoint gives: an object sent as JSON, a Buffer or string sent as is, or a `fail` step.
 * @typedef {object | Buffer | string | FailStep} EndpointResponse
 */

export {};
