// The tool-call-repair feature's rules, as plain functions: a tool name the model got slightly wrong matched to an
// offered tool, broken argument JSON healed or marked for a report, arguments cut off by the output limit replaced
// by a readable error object, call ids filled where a server or a message left them out, and the texts the model
// and the user read. The gateway transform (transforms.mjs) and the plugin (plugin.mjs) apply them.
//
// Ported from Kilo Code (MIT, commit 7c44bcc): packages/opencode/src/session/llm.ts (`experimental_repairToolCall`,
// the `case` repair) and src/tool/tool.ts (`InvalidArgumentsError`'s message); and from Unsloth Studio (AGPL-3.0,
// commit 2453070): studio/backend/core/inference/tool_loop_controller.py (`_canonical_tool_name`, `_web_fetch_alias`,
// `coerce_tool_arguments`, `_single_string_argument`, `_unreadable_arguments_summary`, `TRUNCATED_TOOL_TURN_MESSAGE`)
// and studio/backend/models/inference.py (the missing `tool_call_id` repair).
import { randomBytes } from "node:crypto";
import { coerceArguments } from "./coerce.mjs";
import { looksCutOff, relaxedJsonObject, repairBrackets, strictJson } from "./json.mjs";

/**
 * Tools a markerless text form never calls, and a fuzzy name repair never reaches: a call to one of them must name
 * it exactly, since quoted prose or a near-miss would run code or change files. LittleWhale's ids of Unsloth Studio's
 * execution class (`python`, `terminal`, `edit_file`, `create_skill`, `update_memory`, kept as they are), plus every
 * tool whose name starts with `mcp__`.
 */
export const EXECUTION_CLASS = new Set([
  "bash", "pwsh", "write", "edit", "apply_patch", "str_replace_editor", "run_code", "terminal_open", "terminal_send", "terminal_signal", "job_kill",
  "workflow", "ralph", "memory_write", "memory_delete", "write_context", "write_compacted_context", "reset_context",
  "python", "terminal", "edit_file", "create_skill", "update_memory",
]);

/** The prefix of MCP tools' names (DECISIONS.md C14). */
export const MCP_PREFIX = "mcp__";

/**
 * Whether a tool must be called by its exact name: an execution-class or MCP tool.
 * @param {string} name
 * @returns {boolean}
 */
export function isExecutionClass(name) {
  const trimmed = String(name ?? "").trim();
  return EXECUTION_CLASS.has(trimmed) || trimmed.startsWith(MCP_PREFIX);
}

/** Page-read names other harnesses ship, which models call for web_search with a URL (Unsloth `_WEB_FETCH_ALIASES`). */
const WEB_FETCH_ALIASES = new Set(["web_fetch", "webfetch", "fetch", "fetch_url", "url_fetch", "fetch_page", "fetch_webpage"]);

/** Argument keys that hold a URL for web_search (Unsloth `_WEB_SEARCH_URL_ALIASES`). */
const URL_KEYS = ["url", "uri", "href", "link"];

/** The key two names share when they differ only in case and `-` against `_`. */
const nameKey = (name) => name.toLowerCase().replaceAll("-", "_");

/**
 * The offered tool a call's name means, under a repair mode: `off` keeps the name; `case` (Kilo Code) takes the
 * trimmed, lowercased name when a tool has it; `fuzzy` (Unsloth Studio) takes the one tool whose name matches
 * ignoring case and `-`/`_`, never an execution-class or MCP tool, and maps a page-read name to `web_search` when
 * `web_search` is offered, no tool has that name, and the arguments name a URL.
 * @param {string} name
 * @param {string[]} offered  the tool names the request offers
 * @param {"off" | "case" | "fuzzy"} mode
 * @param {unknown} [args]  the parsed arguments, for the web_search alias
 * @returns {string}  the name to call; the given one when nothing matches
 */
export function repairName(name, offered, mode, args) {
  if (typeof name !== "string" || offered.includes(name) || mode === "off") return name;
  if (mode === "case") {
    const lower = name.trim().toLowerCase();
    return lower !== name && offered.includes(lower) ? lower : name;
  }
  const trimmed = name.trim();
  // ASCII only: Unicode case folding maps other letters onto ASCII ones.
  if (!trimmed || !/^[\x00-\x7f]*$/.test(trimmed)) return name;
  const matches = offered.filter((tool) => nameKey(tool) === nameKey(trimmed));
  if (matches.length === 1) return isExecutionClass(matches[0]) ? name : matches[0];
  if (matches.length > 1) return name;
  if (offered.includes("web_search") && WEB_FETCH_ALIASES.has(nameKey(trimmed))) {
    const values = args !== null && typeof args === "object" ? args : {};
    if (URL_KEYS.some((key) => typeof values[key] === "string" && values[key].trim())) return "web_search";
  }
  return name;
}

/** The key that marks arguments the gateway could not read; the plugin reports them to the model. */
export const UNPARSED_KEY = "__littlewhale_unparsed_arguments__";

/**
 * The one required string argument of a tool, or null when it has anything else.
 * @param {unknown} parameters  the tool's JSON Schema
 * @returns {string | null}
 */
export function singleStringArgument(parameters) {
  if (parameters === null || typeof parameters !== "object") return null;
  const { properties, required } = parameters;
  if (properties === null || typeof properties !== "object" || !Array.isArray(required)) return null;
  const names = required.filter((item) => typeof item === "string");
  if (names.length !== 1) return null;
  const kind = properties[names[0]]?.type;
  return kind === "string" || (Array.isArray(kind) && kind.includes("string")) ? names[0] : null;
}

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const namesDeclared = (value, properties) => !isObject(properties) || !Object.keys(properties).length || Object.keys(value).some((key) => Object.hasOwn(properties, key));

/**
 * A call's arguments text after the repair mode: `fail-turn` leaves it; `report` marks text that is not a JSON
 * object with UNPARSED_KEY; `heal` reads strict JSON, then the relaxed spelling, then (unless the text was cut
 * off) repaired brackets or, for a tool with one required string argument, the text as that argument, types every
 * value by the schema, and marks what it still cannot read.
 * @param {string} raw  the arguments as the model sent them
 * @param {{ mode: "fail-turn" | "report" | "heal", parameters?: object }} input  the tool's JSON Schema, when offered
 * @returns {{ text: string, how: "unchanged" | "healed" | "unparsed" }}
 */
export function repairArguments(raw, { mode, parameters }) {
  const text = typeof raw === "string" ? raw : "";
  if (mode === "fail-turn" || !text.trim()) return { text, how: "unchanged" };
  const properties = isObject(parameters) ? parameters.properties : undefined;
  const strict = strictJson(text);
  if (isObject(strict)) {
    if (mode !== "heal") return { text, how: "unchanged" };
    const typed = coerceArguments(strict, properties, { repair: true });
    return JSON.stringify(typed) === JSON.stringify(strict) ? { text, how: "unchanged" } : { text: JSON.stringify(typed), how: "healed" };
  }
  const unparsed = { text: JSON.stringify({ [UNPARSED_KEY]: text }), how: "unparsed" };
  if (mode !== "heal") return unparsed;
  const healed = (value) => ({ text: JSON.stringify(coerceArguments(value, properties, { repair: true })), how: "healed" });
  const relaxed = relaxedJsonObject(text);
  if (relaxed && namesDeclared(relaxed, properties)) return healed(relaxed);
  if (looksCutOff(text)) return unparsed;
  if (text.trim().startsWith("{")) {
    const repaired = repairBrackets(text.trim());
    if (isObject(repaired) && namesDeclared(repaired, properties)) return healed(repaired);
  }
  const key = singleStringArgument(parameters);
  if (key !== null) return healed({ [key]: text });
  return unparsed;
}

/**
 * The text a model reads when a call's arguments break its tool's schema or are not JSON (Kilo Code's
 * `InvalidArgumentsError` message, kilo packages/opencode/src/tool/tool.ts).
 * @param {string} tool
 * @param {string} detail  what is wrong
 * @returns {string}
 */
export function invalidArgumentsText(tool, detail) {
  return `The ${tool} tool was called with invalid arguments: ${detail}.\nPlease rewrite the input so it satisfies the expected schema.`;
}

/**
 * Why a text is not a JSON object, as JSON's parser says it.
 * @param {string} text
 * @returns {string}
 */
export function parseProblem(text) {
  try {
    const value = JSON.parse(text);
    return isObject(value) ? "" : "the arguments are not a JSON object";
  } catch (error) {
    return String(error?.message ?? error);
  }
}

/**
 * The arguments a call cut off by the output limit replays with: parseable JSON, since a replayed call whose
 * arguments do not parse fails the next request (Unsloth `_unreadable_arguments_summary`).
 * @param {string} fragment  the arguments as far as they came
 * @returns {string}
 */
export function cutOffArguments(fragment) {
  return JSON.stringify({ error: `arguments were cut off after ${fragment.length} characters and could not be read` });
}

/** Sent to the user when an answer cut off by the output limit held tool calls, which do not run (Unsloth Studio). */
export const TRUNCATED_TOOL_TURN_MESSAGE =
  "The model stopped before completing its tool calls. These tool calls were not run. Retry with smaller changes or more room for the response.";

/**
 * Sent to the user when a call's name was repaired.
 * @param {string} from
 * @param {string} to
 * @returns {string}
 */
export function renamedNote(from, to) {
  return `The model called a tool named "${from}", which is not offered; the call was sent to "${to}".`;
}

/**
 * Sent to the user when a call's arguments were healed.
 * @param {string} tool
 * @param {string} raw  the arguments as the model wrote them
 * @returns {string}
 */
export function healedNote(tool, raw) {
  return `The arguments of a call of ${tool} were repaired before it ran. The model wrote: ${raw}`;
}

/** Sent to the user when a call came without an id and got one. */
export const ID_NOTE = "The model's server sent a tool call without an id; the call was given one.";

/**
 * A call id as Unsloth Studio makes one: `call_` and 16 hexadecimal digits.
 * @returns {string}
 */
export function newCallId() {
  return `call_${randomBytes(8).toString("hex")}`;
}

/**
 * Chat Completions messages with an id on each tool result that lacks one, in Unsloth Studio's order: the
 * unanswered call of the same name in the assistant message before it, else its first unanswered call, else a new id.
 * @param {object[]} messages
 * @returns {{ messages: object[], changed: boolean }}
 */
export function fillToolResultIds(messages) {
  if (!Array.isArray(messages)) return { messages, changed: false };
  let changed = false;
  let pending = [];
  const out = messages.map((message) => {
    if (message?.role === "assistant") {
      pending = Array.isArray(message.tool_calls) ? message.tool_calls.filter((call) => typeof call?.id === "string").map((call) => ({ id: call.id, name: call.function?.name })) : [];
      return message;
    }
    if (message?.role !== "tool") return message;
    if (typeof message.tool_call_id === "string" && message.tool_call_id) {
      pending = pending.filter((call) => call.id !== message.tool_call_id);
      return message;
    }
    const index = Math.max(pending.findIndex((call) => message.name && call.name === message.name), 0);
    const id = pending[index]?.id ?? newCallId();
    if (pending.length) pending.splice(index, 1);
    changed = true;
    return { ...message, tool_call_id: id };
  });
  return { messages: out, changed };
}
