// The tool-argument-elision feature's rules: the receipt that stands in for the large arguments of a tool call that
// already got its answer, which calls get one, and how a later call that copies a receipt is recognized. Pure
// functions over strings and "items" (`{ seq, message }`, one per surface node in request order).
//
// Ported from Unsloth Studio (AGPL-3.0, commit 2453070), studio/backend/core/inference/context_window.py
// (`_compacted_arguments`, the receipt phrases and floors, `compaction_receipt_field`, `_reply_proves_a_write`,
// `_reply_shows_execution`, `compact_completed_tool_arguments`) and the refusal in tools.py (`execute_tool`): the
// phrases, floors, path keys, and refusal text are Unsloth Studio's, with LittleWhale's file tools in place of
// `edit_file` and LittleWhale's refusals among the replies that show a call did not run.
import { createHash } from "node:crypto";
import { roleOf } from "../compaction-strategy/surface.mjs";

/** Argument keys that name a file: never elided, since the receipt promises the file holds the content. */
export const PATH_KEYS = ["path", "file_path", "filePath"];

/** The longest path a receipt names; a longer one is left out of it. */
export const RECEIPT_PATH_MAX_CHARS = 120;

/** Below this total, a call's arguments are left whole: a receipt is about a hundred characters. */
export const TOTAL_FLOOR_CHARS = 1024;

/** The shortest leaf elided when the arguments total at least TOTAL_FLOOR_CHARS. */
export const AGGREGATE_LEAF_FLOOR = 256;

/** The shortest leaf elided when the arguments total less (Unsloth Studio's `_ARG_COMPACTION_FLOOR_CHARS`). */
export const LEAF_FLOOR = 1024;

/** The shortest leaf of a refused call elided: a leaf shorter than its own receipt costs room. */
export const REFUSED_LEAF_FLOOR = 110;

/** The receipt of a call refused before it ran. */
export const REFUSED_PHRASE = "of arguments you sent, elided; this call was refused before it ran and nothing was written";

/** The receipt of a file write whose answer shows it landed; `{where}` becomes ` to <path>` or nothing. */
export const COMPLETED_PHRASE = "of arguments you sent, already written{where}; elided to save room. Not tool output; the file on disk holds it.";

/** The receipt of any other call that ran. */
export const COMPLETED_NEUTRAL_PHRASE = "of arguments you sent, elided to save room; the call already ran. Not tool output";

/** The phrases by the one-letter kind the request field carries: completed write, neutral, refused. */
export const PHRASES = { c: COMPLETED_PHRASE, n: COMPLETED_NEUTRAL_PHRASE, r: REFUSED_PHRASE };

/** The tools whose answer can prove a file was written (Unsloth Studio's `_FILE_WRITING_TOOLS`, `edit_file`). */
export const FILE_WRITING_TOOLS = ["write", "edit", "apply_patch"];

/** Words at the head of an answer that say the call failed: the write wording would claim a file that never landed. */
export const FAILED_REPLY_MARKERS = ["error", "failed", "not found", "no such file", "traceback"];

/** Words anywhere in an answer that leave a write unproven. */
export const INCONCLUSIVE_REPLY_MARKERS = ["no context room left", "chars for the model;"];

/** Words at the head of an answer that say the call never ran: Unsloth Studio's, and LittleWhale's refusals. */
export const DID_NOT_RUN_MARKERS = ["the user declined to run this tool call", "could not be read", "nothing ran", "nothing was run", "nothing was written", "was refused", "was not run"];

/** How many characters of an answer's head are read for those markers. */
const HEAD_CHARS = 200;

const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const PHRASE_PATTERN = [REFUSED_PHRASE, COMPLETED_PHRASE, COMPLETED_NEUTRAL_PHRASE].map((phrase) => escape(phrase).replace(escape("{where}"), `(?: to [^\\n]{1,${RECEIPT_PATH_MAX_CHARS}})?`)).join("|");

/** A string that is only a receipt: bracketed for a leaf, bare for unreadable arguments. */
export const RECEIPT_LEAF = new RegExp(`^(?:<\\d+ chars (?:${PHRASE_PATTERN})>|\\d+ chars (?:${PHRASE_PATTERN}))$`);

/** The key that holds the receipt of arguments that were not a JSON object (Unsloth Studio's `_unsloth_compacted`). */
export const UNREADABLE_KEY = "_littlewhale_elided";

/**
 * The refusal a call gets when one of its arguments is a receipt copied from the history.
 * @param {string} tool
 * @param {string} field  where the receipt is, as `edits[0].new_string`
 * @returns {string}
 */
export function receiptRefusal(tool, field) {
  return `${tool} '${field}' is a placeholder that stood in for earlier arguments to save room, not content, so nothing ran. Write the actual content out in full.`;
}

/** The total length of a value's strings, at any depth. */
function leaves(value) {
  if (typeof value === "string") return value.length;
  if (Array.isArray(value)) return value.reduce((total, item) => total + leaves(item), 0);
  if (value && typeof value === "object") return Object.values(value).reduce((total, item) => total + leaves(item), 0);
  return 0;
}

/**
 * The receipt that replaces a call's arguments, as a JSON string, or null to keep them: every large string leaf
 * becomes `<N chars PHRASE>`, path keys stay, and a receipt that would not be shorter is not used.
 * @param {string} args  the arguments as the model wrote them
 * @param {string} phrase  one of the three phrases
 * @returns {string | null}
 */
export function compactedArguments(args, phrase) {
  if (typeof args !== "string") return null;
  const refused = phrase === REFUSED_PHRASE;
  if (!refused && args.length < TOTAL_FLOOR_CHARS) return null;
  let parsed;
  try {
    parsed = JSON.parse(args);
  } catch {
    const unreadable = JSON.stringify({ [UNREADABLE_KEY]: `${args.length} chars ${phrase.replace("{where}", "")}` });
    return unreadable.length < args.length ? unreadable : null;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const path = parsed.path || parsed.file_path || parsed.filePath;
  const floor = refused ? REFUSED_LEAF_FLOOR : leaves(parsed) >= TOTAL_FLOOR_CHARS ? AGGREGATE_LEAF_FLOOR : LEAF_FLOOR;
  let elided = 0;
  const shrink = (value, key = "") => {
    if (PATH_KEYS.includes(key)) return value;
    if (typeof value === "string" && value.length >= floor) {
      elided += value.length;
      const where = path && String(path).length <= RECEIPT_PATH_MAX_CHARS ? ` to ${path}` : "";
      // `old_string` names text the edit removed: the write wording is true only of what it wrote.
      const leafPhrase = key === "old_string" ? COMPLETED_NEUTRAL_PHRASE : phrase;
      return `<${value.length} chars ${leafPhrase.replace("{where}", where)}>`;
    }
    if (Array.isArray(value)) return value.map((item) => shrink(item, key));
    if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([inner, item]) => [inner, shrink(item, inner)]));
    return value;
  };
  const kept = Object.fromEntries(Object.entries(parsed).map(([key, value]) => [key, shrink(value, key)]));
  if (!elided) return null;
  const compacted = JSON.stringify(kept);
  return compacted.length < args.length ? compacted : null;
}

/**
 * Where the first argument that holds only a receipt is, or null.
 * @param {unknown} value  a call's arguments
 * @param {string} [where]
 * @param {string[]} [matchOnly]  keys that may hold one (an edit's `old_string`, which may repair a file)
 * @returns {string | null}
 */
export function receiptField(value, where = "", matchOnly = []) {
  if (typeof value === "string") return RECEIPT_LEAF.test(value.trim()) ? where || "arguments" : null;
  let entries;
  if (Array.isArray(value)) entries = value.map((item, index) => [`${where}[${index}]`, item]);
  else if (value && typeof value === "object") entries = Object.entries(value).filter(([key]) => !matchOnly.includes(key)).map(([key, item]) => [where ? `${where}.${key}` : key, item]);
  else return null;
  for (const [inner, item] of entries) {
    const found = receiptField(item, inner, matchOnly);
    if (found !== null) return found;
  }
  return null;
}

/** The text of a result's content. */
const textOf = (content) => (typeof content === "string" ? content : (content ?? []).filter((block) => block?.type === "text").map((block) => block.text).join("\n"));

/**
 * Whether an answer shows its call ran: not a refusal or a call nobody approved.
 * @param {unknown} content
 * @returns {boolean}
 */
export function replyShowsExecution(content) {
  const head = textOf(content).slice(0, HEAD_CHARS).trim().toLowerCase();
  return !DID_NOT_RUN_MARKERS.some((marker) => head.includes(marker));
}

/**
 * Whether an answer proves a file tool wrote its file.
 * @param {string} tool
 * @param {unknown} content
 * @returns {boolean}
 */
export function replyProvesWrite(tool, content) {
  if (!FILE_WRITING_TOOLS.includes(tool)) return false;
  const text = textOf(content);
  const lowered = text.toLowerCase();
  if (INCONCLUSIVE_REPLY_MARKERS.some((marker) => lowered.includes(marker))) return false;
  const head = text.slice(0, HEAD_CHARS).trim().toLowerCase();
  return !FAILED_REPLY_MARKERS.some((marker) => head.includes(marker));
}

/**
 * The phrase kind of an answered call: `r` refused, `c` a proven write, `n` anything else.
 * @param {string} tool
 * @param {unknown} content  its answer
 * @returns {"r" | "c" | "n"}
 */
export function phraseKind(tool, content) {
  if (!replyShowsExecution(content)) return "r";
  return replyProvesWrite(tool, content) ? "c" : "n";
}

/**
 * A short digest of a call's arguments, which tells the gateway the arguments it sees are the ones elided.
 * @param {string} args
 * @returns {string}
 */
export function digestOf(args) {
  return createHash("sha256").update(String(args)).digest("hex").slice(0, 16);
}

/**
 * The calls whose arguments are sent as receipts: those in assistant messages before seq `through` that got an
 * answer, each with its tool, kind, and digest, when the receipt is shorter than the arguments.
 * @param {{ seq: number | null, message: object | null }[]} items
 * @param {number} through  the seq of the last surface node when the arguments were elided
 * @returns {Map<string, { tool: string, kind: "r" | "c" | "n", digest: string, args: string, receipt: string }>}
 */
export function elidedCalls(items, through) {
  const answers = new Map();
  for (const item of items) if (roleOf(item.message) === "tool") answers.set(String(item.message.toolCallId), item.message.content);
  const calls = new Map();
  for (const item of items) {
    if (roleOf(item.message) !== "assistant" || item.seq === null || item.seq === undefined || item.seq >= through) continue;
    for (const block of item.message.content ?? []) {
      if (block?.type !== "tool-call" || !answers.has(String(block.id))) continue;
      const kind = phraseKind(block.name, answers.get(String(block.id)));
      const receipt = compactedArguments(block.arguments, PHRASES[kind]);
      if (receipt !== null) calls.set(String(block.id), { tool: block.name, kind, digest: digestOf(block.arguments), args: block.arguments, receipt });
    }
  }
  return calls;
}

/**
 * A Chat Completions body whose tool calls named in `calls` carry their receipts, where the arguments sent are the
 * ones elided (their digest matches).
 * @param {object} body
 * @param {Record<string, { d: string, p: "r" | "c" | "n" }>} calls
 * @returns {object}
 */
export function applyReceipts(body, calls) {
  let changed = false;
  const messages = (body.messages ?? []).map((message) => {
    if (message?.role !== "assistant" || !Array.isArray(message.tool_calls)) return message;
    let touched = false;
    const toolCalls = message.tool_calls.map((toolCall) => {
      const entry = calls[toolCall?.id];
      const args = toolCall?.function?.arguments;
      if (!entry || typeof args !== "string" || digestOf(args) !== entry.d) return toolCall;
      const receipt = compactedArguments(args, PHRASES[entry.p] ?? COMPLETED_NEUTRAL_PHRASE);
      if (receipt === null) return toolCall;
      touched = true;
      return { ...toolCall, function: { ...toolCall.function, arguments: receipt } };
    });
    if (!touched) return message;
    changed = true;
    return { ...message, tool_calls: toolCalls };
  });
  return changed ? { ...body, messages } : body;
}
