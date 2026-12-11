// The one error class the engine throws to its clients, with the codes api.md names, and the conversion of a
// runtime command's refusal into it. A failure inside a turn is not thrown: it is an answer with `error: true`
// (host/answer.mjs). This module holds no logic beyond building errors.

/** The codes of an EngineError, as api.md names them. */
export const ERROR_CODES = ["DEFINITION_INVALID", "RUNTIME_UNAVAILABLE", "RUNTIME_UNHEALTHY", "SESSION_UNAVAILABLE", "NODE_CLOSED", "INVALID_REQUEST"];

/** The codes a node command's failure carries besides INVALID_REQUEST, as its feature gives them (api.md, "Commands"). */
export const COMMAND_ERROR_CODES = ["UNKNOWN_COMMAND", "UNKNOWN_SESSION", "REFUSED", "BUSY", "UNAVAILABLE", "FAILED"];

/**
 * An error the engine throws: a `code` a client can route on, a `message` for a person, and the fields api.md
 * names for that code (`problems` for DEFINITION_INVALID, `rows` for RUNTIME_UNHEALTHY).
 */
export class EngineError extends Error {
  /**
   * @param {string} code  one of ERROR_CODES
   * @param {string} message  what is wrong and what to do about it
   * @param {Record<string, unknown>} [fields]  extra fields set on the error, such as `problems` or `rows`
   */
  constructor(code, message, fields = {}) {
    super(message, fields.cause === undefined ? undefined : { cause: fields.cause });
    this.name = "EngineError";
    this.code = code;
    for (const [key, value] of Object.entries(fields)) if (key !== "cause") this[key] = value;
  }
}

/**
 * An error as the engine throws it to a client: an EngineError is kept; any other keeps its message and `code`
 * (`FAILED` when it has none), with the original as its `cause`. Used for what the runtime answers a command with.
 * @param {unknown} error
 * @returns {EngineError}
 */
export function asEngineError(error) {
  if (error instanceof EngineError) return error;
  const code = typeof error?.code === "string" && error.code ? error.code : "FAILED";
  return new EngineError(code, error?.message ?? String(error), { cause: error });
}
