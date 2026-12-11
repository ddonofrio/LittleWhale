// The text-tool-calls feature's rules, as plain functions: which calls found in text become tool calls, the
// arguments they are sent with, the ids that mark them, the notes the user and the model read, and which server
// errors are a refusal to parse the answer as tool calls. The parser is parse.mjs; the stream holder stream.mjs.
//
// Ported from Unsloth Studio (AGPL-3.0, commit 2453070): studio/backend/core/tool_healing.py (`_markerless_promotable`),
// studio/backend/core/inference/tool_loop_controller.py (`tool_call_limit_nudge`), studio/backend/core/inference/
// stream_errors.py (`_TOOL_PARSE_REJECTIONS`, `is_tool_parse_rejection`), and llama_cpp.py (`_MAX_TOOL_CALLS_PER_TURN`).
import { randomBytes } from "node:crypto";
import { coerceArguments } from "../tool-call-repair/coerce.mjs";
import { isExecutionClass } from "../tool-call-repair/rules.mjs";

/** The prefix of the ids of calls recognized in text, so the plugin can tell them from the model's own calls. */
export const TEXT_CALL_PREFIX = "call_text_";

/**
 * A new id for a call recognized in text: the prefix and 16 hexadecimal digits.
 * @returns {string}
 */
export function textCallId() {
  return `${TEXT_CALL_PREFIX}${randomBytes(8).toString("hex")}`;
}

/**
 * Whether a call found in text becomes a tool call: it names a tool the request offers, by its exact name, and a
 * markerless form (bare JSON, `call:NAME{}`, `NAME[ARGS]{}`) never calls an execution-class or MCP tool, since
 * quoted prose would run code.
 * @param {{ name: string, markerless: boolean }} found
 * @param {Set<string>} offered
 * @returns {boolean}
 */
export function promotable(found, offered) {
  if (!offered.has(found.name)) return false;
  return !(found.markerless && isExecutionClass(found.name));
}

/**
 * The tool names a markerless form may call: offered, and not execution-class or MCP.
 * @param {Iterable<string>} offered
 * @returns {string[]}
 */
export function markerlessNames(offered) {
  return [...offered].filter((name) => !isExecutionClass(name));
}

/**
 * The arguments text a call found in text is sent with: a string the model wrote stays as written; an object has
 * its values typed by the tool's schema (values in XML arrive as text).
 * @param {Record<string, unknown> | string} args
 * @param {object | undefined} parameters  the tool's JSON Schema
 * @returns {string}
 */
export function argumentsText(args, parameters) {
  if (typeof args === "string") return args;
  return JSON.stringify(coerceArguments(args, parameters?.properties));
}

/** How much of the text a call came from the notice quotes. */
export const NOTE_TEXT_LIMIT = 2000;

/**
 * Sent to the user when calls written as text were turned into tool calls; it quotes the text they came from.
 * @param {string[]} names
 * @param {string} text
 * @returns {string}
 */
export function promotedNote(names, text) {
  const quoted = text.length > NOTE_TEXT_LIMIT ? `${text.slice(0, NOTE_TEXT_LIMIT)}…` : text;
  return `The model wrote ${names.length === 1 ? "a tool call" : `${names.length} tool calls`} as text, which ${names.length === 1 ? "was" : "were"} turned into ${names.length === 1 ? "a call" : "calls"} of ${[...new Set(names)].join(", ")}. The text was: ${quoted}`;
}

/** At most this many calls recognized in text run in one step (Unsloth Studio's `_MAX_TOOL_CALLS_PER_TURN`). */
export const DEFAULT_MAX_TEXT_CALLS = 8;

/**
 * The note a call past the limit gets instead of running, naming every call of the step that did not run
 * (Unsloth Studio's `tool_call_limit_nudge`).
 * @param {{ name: string, arguments: string }[]} skipped
 * @param {number} limit
 * @returns {string}
 */
export function overLimitText(skipped, limit) {
  const described = skipped.map((item) => `${item.name} ${item.arguments}`).join("; ");
  return `${skipped.length} more tool call(s) in this batch were not executed because at most ${limit} tool calls run per turn: ${described}. Call them again if you still need their results, and do not describe results you did not receive.`;
}

/** The starts of the errors llama-server sends when it cannot parse an answer as tool calls (Unsloth Studio). */
export const TOOL_PARSE_REJECTIONS = [
  "the model produced output that does not match the expected",
  "failed to parse input at pos",
  "failed to parse tool call arguments as json",
];

/** Sent to the user when a step is asked again after such a refusal (Unsloth Studio's log line, llama_cpp.py). */
export const REJECTION_NOTICE = "The model's server could not parse the reply as tool calls; asking again with its tool-call parser off.";

/**
 * Whether a failed model request is the server refusing to parse the answer as tool calls. The message is read as
 * the runtime reports it, which wraps the server's own message (`500: {"error": …}`), so a rejection may sit inside.
 * @param {{ message?: string } | undefined} failure
 * @returns {boolean}
 */
export function isToolParseRejection(failure) {
  const message = String(failure?.message ?? "").toLowerCase();
  return TOOL_PARSE_REJECTIONS.some((start) => message.includes(start));
}

/**
 * Whether a response format constrains the answer, so text must not become tool calls.
 * @param {unknown} format  the request's `response_format`
 * @returns {boolean}
 */
export function constrainingFormat(format) {
  return format !== null && typeof format === "object" && (format.type === "json_object" || format.type === "json_schema");
}
