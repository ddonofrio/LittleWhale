// The tool-result-notes rules: when a tool keeps returning the same result, and when a result had no room in the
// context window, and the notes the model reads then. Plain functions of results, counters, and token counts;
// plugin.mjs keeps one counter per agent and appends the notes.
//
// Ported from Unsloth Studio (AGPL-3.0), commit 2453070ae4802f4e14ecffd10e593c613a1f70f8:
// studio/backend/core/inference/tool_call_parser.py (starved_result_message, repeated_result_message) and
// studio/backend/core/inference/llama_cpp.py (_MAX_IDENTICAL_TOOL_RESULTS, _MIN_USEFUL_RESULT_TOKENS,
// _WINDOW_NOTICE_MARKER, _ZERO_ROOM_MARKER, and the no-progress guard's key in the GGUF tool loop).
import { createHash } from "node:crypto";
import { callAsDeclared } from "../../definition/arguments.mjs";

/** Below this many tokens of room, a result has no room in the window (Unsloth's _MIN_USEFUL_RESULT_TOKENS). */
export const MIN_USEFUL_RESULT_TOKENS = 64;

/** Text that marks a result as the window's notice rather than the tool's output (Unsloth's _WINDOW_NOTICE_MARKER and _ZERO_ROOM_MARKER). */
export const WINDOW_NOTICE_MARKERS = ["chars for the model;", "no context room left"];

/**
 * Whether a call only reads, so that the same result again says that there is nothing new to read. A tool that acts may
 * answer in the same words each time it does something: its result says nothing of what a further call would do. Read
 * from the tool's declaration, as it holds for this call; a tool nobody declares, such as one of an MCP server, counts
 * as one that acts.
 * @param {Record<string, import("../../definition/arguments.mjs").Declaration>} declarations  those of the agent's tools, by name
 * @param {string} tool
 * @param {Record<string, unknown> | undefined} args
 * @returns {boolean}
 */
export function onlyReads(declarations, tool, args) {
  return callAsDeclared(declarations, tool, args ?? {}).declaration?.readOnly === true;
}

/**
 * Appended to a result a tool that only reads returned the same several times in a row: Unsloth's repeated_result_message.
 * @param {string} tool
 * @param {number} times
 * @returns {string}
 */
export function identicalResultNote(tool, times) {
  return `\n\n[${tool} returned exactly this ${times} times; it will not change. Continue from what you have, in parts if needed, and finish the task.]`;
}

/**
 * Appended to a result that had no room in the window: Unsloth's starved_result_message.
 * @param {string} tool
 * @returns {string}
 */
export function noRoomNote(tool) {
  return `\n\n[No room in the window for this result, so ${tool} returned nothing usable. Re-reading will not help. Continue from what you have, and deliver the work in parts if it will not fit at once.]`;
}

/**
 * Whether a result is the window's notice that it was cut, not the tool's output.
 * @param {string} text
 * @returns {boolean}
 */
export function isWindowNotice(text) {
  return WINDOW_NOTICE_MARKERS.some((marker) => text.includes(marker));
}

/** The SHA-1 of a text, hex. */
const sha1 = (text) => createHash("sha1").update(text).digest("hex");

/** A JSON value with every object's keys sorted. */
function sorted(value) {
  if (Array.isArray(value)) return value.map(sorted);
  if (value !== null && typeof value === "object") return Object.fromEntries(Object.keys(value).sort().map((key) => [key, sorted(value[key])]));
  return value;
}

/**
 * The identity of a result: the tool, the result, and the arguments, unless the result had no room or is the
 * window's notice, when the same notice for other arguments is the same result.
 * @param {{ tool: string, text: string, args: unknown, starved: boolean }} input
 * @returns {string}
 */
export function resultKey({ tool, text, args, starved }) {
  const argsHash = starved || isWindowNotice(text) ? null : sha1(JSON.stringify(sorted(args ?? {})));
  return JSON.stringify([tool, sha1(text), argsHash]);
}

/**
 * Count one result. At `limit` identical results in a row the count is returned and starts over; otherwise null.
 * @param {{ lastKey: string | null, runs: number }} state  changed in place
 * @param {string} key
 * @param {number | null} limit  null never
 * @returns {number | null}  how many times in a row, when the note is due
 */
export function countResult(state, key, limit) {
  if (key === state.lastKey) state.runs += 1;
  else Object.assign(state, { lastKey: key, runs: 1 });
  if (limit === null || state.runs < limit) return null;
  const times = state.runs;
  Object.assign(state, { lastKey: null, runs: 0 });
  return times;
}

/**
 * The room a result had in the window: the window, less the request that asked for the call and the answer that
 * made it. Null when the window or the request's size is unknown.
 * @param {{ contextWindow: number | null, inputTokens?: number, outputTokens?: number } } input
 * @returns {number | null}
 */
export function roomFor({ contextWindow, inputTokens, outputTokens }) {
  if (!contextWindow || !Number.isFinite(inputTokens)) return null;
  return contextWindow - inputTokens - (outputTokens ?? 0);
}

/**
 * Whether a result had no room: under the floor, and empty or the window's notice. A short result such as "OK" may
 * be whole, so it is not.
 * @param {{ room: number | null, text: string }} input
 * @returns {boolean}
 */
export function isStarved({ room, text }) {
  return room !== null && room < MIN_USEFUL_RESULT_TOKENS && (!text.trim() || isWindowNotice(text));
}
