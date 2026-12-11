// Tool calls a model wrote as text, in the dialects small models emit: where each call starts and ends in the
// text, the tool it names, and its arguments. Thoughts (`<think>`, `[THINK]`) and inline code hold no calls; the
// markerless forms (bare JSON, Gemma's `call:NAME{}`, `NAME[ARGS]{}`) are found outside any code at all, and are
// flagged so the caller promotes them only for tools that may be called that way (rules.mjs). Plain functions; they
// do not stream (stream.mjs) or decide which tools a request offers.
//
// Ported from Unsloth Studio (AGPL-3.0, commit 2453070): studio/backend/core/tool_healing.py
// (`parse_tool_calls_from_text`, `_build_markers`, `_glued_call_objects`, code spans and tag mentions, think spans)
// and studio/backend/core/inference/tool_call_parser.py (the DeepSeek, Kimi, GLM, MiniMax, LFM2, Mistral, Llama 3,
// and Gemma 4 parsers). The dialects and their markers are Unsloth Studio's; the scanning is written anew.
import { relaxedJsonObject, relaxedObjectEnd } from "../tool-call-repair/json.mjs";
import { readMapping, readPythonCall } from "./loose.mjs";

/**
 * A tool call found in text.
 * @typedef {{ start: number, end: number, name: string, args: Record<string, unknown> | string, dialect: string,
 *   markerless: boolean, textValues: boolean }} TextCall
 *   `args` is an object, or a string for arguments the model wrote as a JSON string; `textValues` is true when
 *   values arrived as raw text (XML parameters) and are typed by the tool's schema before the call is sent.
 */

/** The dialects, by id, for tests and documentation. */
export const DIALECTS = [
  "hermes", "function-xml", "glm", "gemma", "python-tag", "mistral", "deepseek", "kimi", "minimax", "lfm", "bare-json", "gemma-bare", "rehearsal",
];

const DEEPSEEK_OPEN = /<｜(?:tool▁calls▁begin|tool_calls_begin|tool calls begin|tool\\_calls\\_begin|tool▁calls)｜>/g;
const DEEPSEEK_END = "<｜tool▁calls▁end｜>";
const KIMI_SECTION_END = "<|tool_calls_section_end|>";
const KIMI_CALL_BEGIN = "<|tool_call_begin|>";
const KIMI_ARG_BEGIN = "<|tool_call_argument_begin|>";
const MINIMAX_CLOSE = "</minimax:tool_call>";
const LFM_START = "<|tool_call_start|>";
const PYTHON_TAG = "<|python_tag|>";
const MISTRAL_TRIGGER = "[TOOL_CALLS]";

/** Thoughts: a closed or still-open `<think>` or `[THINK]` block (Unsloth `_THINK_TAG_RE`). */
const THINK = /<think>[\s\S]*?(?:<\/think>|$)|\[THINK\][\s\S]*?(?:\[\/THINK\]|$)/g;
/** Fenced code blocks, then inline code runs of one or two backticks (Unsloth `_CODE_SPAN_RE`). */
const FENCE = /^[ \t]*(?:>[ \t]*)*(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:^[ \t]*(?:>[ \t]*)*\1[`~]*[ \t\r]*$|(?![\s\S]))/gm;
const INLINE_CODE = /``(?:[^`]|`(?!`))*?``|`[^`\n]*`/g;

/** Spans of every match of a pattern. */
const spansOf = (pattern, text) => [...text.matchAll(pattern)].map((match) => [match.index, match.index + match[0].length]);
const inside = (spans, pos) => spans.some(([start, end]) => start <= pos && pos < end);

/**
 * Where the text holds thoughts, and code: the spans no call starts in.
 * @param {string} text
 * @returns {{ think: [number, number][], inline: [number, number][], fenced: [number, number][] }}
 */
export function maskedSpans(text) {
  const think = spansOf(THINK, text);
  // A template that opened the thought itself leaves only its close: the text before it is thought.
  const close = /<\/think>|\[\/THINK\]/.exec(text);
  const open = /<think>|\[THINK\]/.exec(text);
  if (close && (!open || close.index < open.index)) think.unshift([0, close.index + close[0].length]);
  const fenced = spansOf(FENCE, text);
  const inline = spansOf(INLINE_CODE, text).filter(([start]) => !inside(fenced, start));
  return { think, inline, fenced };
}

/** The end of the JSON-ish object starting at `i` (its `{`), honoring either quote; -1 when it never closes. */
function objectEnd(text, i) {
  const end = relaxedObjectEnd(text, i);
  if (end !== null) return end;
  let depth = 0;
  let string = false;
  for (let j = i; j < text.length; j += 1) {
    const c = text[j];
    if (string) {
      if (c === "\\") j += 1;
      else if (c === '"') string = false;
    } else if (c === '"') string = true;
    else if (c === "{") depth += 1;
    else if (c === "}" && --depth === 0) return j;
  }
  return -1;
}

/** The object a call body spells, strict JSON or relaxed; null when neither reads one. */
const readObject = (body) => relaxedJsonObject(body);

/** The arguments of a call object: `arguments`, else Llama 3.2's `parameters`, else `args`. */
function callArguments(object) {
  const args = object.arguments ?? object.parameters ?? object.args ?? {};
  if (typeof args === "string") {
    const parsed = relaxedJsonObject(args);
    return parsed ?? args;
  }
  return args !== null && typeof args === "object" && !Array.isArray(args) ? args : {};
}

const isCallObject = (object) => object !== null && typeof object === "object" && typeof object.name === "string" && object.name.length > 0;

/** The index just past `pattern` when it follows `i` after whitespace, else `i`. */
function after(text, i, pattern) {
  const match = pattern.exec(text.slice(i));
  return match && match.index === 0 ? i + match[0].length : i;
}

const call = (start, end, name, args, dialect, extra = {}) => ({ start, end, name, args, dialect, markerless: false, textValues: false, ...extra });

/** Hermes and Qwen: `<tool_call>{"name": …, "arguments": …}</tool_call>`, several objects glued in one tag too. */
function hermes(text) {
  const out = [];
  for (const match of text.matchAll(/(?:<tool_call>|<\|content_invoke_tool_json\|>)\s*\{/g)) {
    let pos = match.index + match[0].length - 1;
    const found = [];
    for (;;) {
      const end = objectEnd(text, pos);
      if (end < 0) break;
      const object = readObject(text.slice(pos, end + 1));
      if (!isCallObject(object)) break;
      found.push({ start: pos, end: end + 1, object });
      const next = after(text, end + 1, /^\s*/);
      if (text[next] !== "{") break;
      pos = next;
    }
    if (!found.length) continue;
    const closeAt = after(text, found.at(-1).end, /^\s*(?:<\/tool_call>|<\|end_message\|>)/);
    found.forEach((item, index) => {
      const start = index === 0 ? match.index : item.start;
      const end = index === found.length - 1 ? closeAt : found[index + 1].start;
      out.push(call(start, end, item.object.name, callArguments(item.object), "hermes"));
    });
  }
  return out;
}

/** Trim the one wrapping newline of an XML parameter's value, keeping indentation (Unsloth `_trim_param_value`). */
function trimValue(value) {
  let text = value;
  if (text.startsWith("\n")) text = text.slice(1);
  if (text.endsWith("\n")) text = text.slice(0, -1);
  return text;
}

/** Qwen3-Coder: `<function=NAME><parameter=KEY>value</parameter></function>`, and the `name="…"` attribute form. */
function functionXml(text) {
  const out = [];
  const opens = [...text.matchAll(/<function(?:=([\w.\-]+)|\s+name="([\w.\-]+)")>/g)];
  opens.forEach((open, index) => {
    const name = open[1] ?? open[2];
    const bodyStart = open.index + open[0].length;
    const limit = index + 1 < opens.length ? opens[index + 1].index : text.length;
    const closeAt = text.indexOf("</function>", bodyStart);
    const wrapAt = text.indexOf("</tool_call>", bodyStart);
    const closed = closeAt >= 0 && closeAt < limit;
    const bodyEnd = closed ? closeAt : wrapAt >= 0 && wrapAt < limit ? wrapAt : limit;
    const body = text.slice(bodyStart, bodyEnd);
    let end = closed ? closeAt + "</function>".length : bodyEnd;
    const params = [...body.matchAll(/<(?:parameter|param)(?:=([\w.\-]+)|\s+name="([\w.\-]+)")>[^\S\n]*/g)];
    let args = {};
    params.forEach((param, p) => {
      const valueEnd = p + 1 < params.length ? params[p + 1].index : body.length;
      const value = body.slice(param.index + param[0].length, valueEnd).replace(/\s*<\/(?:parameter|param)>\s*$/, "");
      args[param[1] ?? param[2]] = trimValue(value);
    });
    if (!params.length && body.trim().startsWith("{")) args = readObject(body) ?? {};
    let start = open.index;
    const before = /<tool_call>\s*$/.exec(text.slice(0, start));
    const wrapClose = /^\s*<\/tool_call>/.exec(text.slice(end));
    if (before && wrapClose) {
      start = before.index;
      end += wrapClose[0].length;
    }
    out.push(call(start, end, name, args, "function-xml", { textValues: params.length > 0 }));
  });
  return out;
}

/** GLM 4.5 to 4.7: `<tool_call>NAME\n<arg_key>k</arg_key><arg_value>v</arg_value></tool_call>`. */
function glm(text) {
  const out = [];
  for (const open of text.matchAll(/<tool_call>\s*([\w.\-]+)\s*(?=\n|<arg_key>|<\/tool_call>)/g)) {
    const bodyStart = open.index + open[0].length;
    const close = text.indexOf("</tool_call>", bodyStart);
    const body = text.slice(bodyStart, close < 0 ? text.length : close);
    const args = {};
    for (const pair of body.matchAll(/<arg_key>([\s\S]*?)<\/arg_key>\s*<arg_value>([\s\S]*?)(?:<\/arg_value>|$)/g)) {
      const value = pair[2];
      const json = /^\s*[[{]/.test(value) ? relaxedJsonObject(value) ?? safeJson(value) : undefined;
      args[pair[1].trim()] = json ?? value;
    }
    out.push(call(open.index, close < 0 ? text.length : close + "</tool_call>".length, open[1], args, "glm", { textValues: true }));
  }
  return out;
}

function safeJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** Gemma 4's argument body at `brace` (its `{`), read up to the matching `}`. */
const gemmaBody = (text, brace) => readMapping(text, brace, ":", "}");

/** Gemma 4: `<|tool_call>call:NAME{key:<|"|>text<|"|>,n:1}<tool_call|>`. */
function gemma(text) {
  const out = [];
  for (const open of text.matchAll(/<\|tool_call>\s*call\s*:\s*([\w.\-]+)\s*\{/g)) {
    const read = gemmaBody(text, open.index + open[0].length - 1);
    out.push(call(open.index, after(text, read.end, /^\s*<tool_call\|>/), open[1], read.value, "gemma"));
  }
  return out;
}

/** Gemma 4 without its wrapper, as a server that drops special tokens sends it: `call:NAME{…}` at a line's start. */
function gemmaBare(text) {
  const out = [];
  for (const open of text.matchAll(/(?<=^|\n|<\/think>)[ \t]*call\s*:\s*([\w.\-]+)\s*\{/g)) {
    const read = gemmaBody(text, open.index + open[0].length - 1);
    if (!read.closed) continue;
    out.push(call(open.index, read.end, open[1], read.value, "gemma-bare", { markerless: true }));
  }
  return out;
}

/** Llama 3: `<|python_tag|>` with a JSON call object, or `NAME.call(k=v)`, several joined by `;`. */
function pythonTag(text) {
  const out = [];
  for (const tag of text.matchAll(/<\|python_tag\|>/g)) {
    let pos = tag.index + PYTHON_TAG.length;
    let first = true;
    for (;;) {
      const at = after(text, pos, /^\s*/);
      const start = first ? tag.index : pos;
      if (text[at] === "{") {
        const end = objectEnd(text, at);
        const object = end < 0 ? null : readObject(text.slice(at, end + 1));
        if (!isCallObject(object)) break;
        out.push(call(start, end + 1, object.name, callArguments(object), "python-tag"));
        pos = end + 1;
      } else {
        const head = /^\s*([\w.\-]+)\s*\.\s*call\s*\(/.exec(text.slice(at));
        if (!head) break;
        const read = readMapping(text, at + head[0].length - 1, "=", ")");
        out.push(call(start, read.end, head[1], read.value, "python-tag"));
        pos = read.end;
      }
      first = false;
      const chain = /^\s*;/.exec(text.slice(pos));
      if (!chain) break;
      pos += chain[0].length;
    }
  }
  return out;
}

/** Mistral: `[TOOL_CALLS][{"name": …, "arguments": …}]`, and v11's `[TOOL_CALLS]NAME[CALL_ID]id[ARGS]{json}`. */
function mistral(text) {
  const out = [];
  let pos = 0;
  for (;;) {
    const trigger = text.indexOf(MISTRAL_TRIGGER, pos);
    if (trigger < 0) break;
    const at = after(text, trigger + MISTRAL_TRIGGER.length, /^\s*/);
    pos = at;
    if (text[at] === "[") {
      // Items one by one: some templates emit arrays without commas between the objects.
      const items = [];
      let i = at + 1;
      for (;;) {
        i = after(text, i, /^[\s,]*/);
        if (text[i] !== "{") break;
        const end = objectEnd(text, i);
        const object = end < 0 ? null : readObject(text.slice(i, end + 1));
        if (!isCallObject(object)) break;
        items.push({ start: i, object });
        i = end + 1;
      }
      if (!items.length) continue;
      const arrayEnd = after(text, after(text, i, /^\s*\](?:\s*<\/s>)?/), /^\s*\[\/TOOL_CALLS\]/);
      items.forEach((item, index) => {
        out.push(call(index === 0 ? trigger : item.start, index + 1 < items.length ? items[index + 1].start : arrayEnd, item.object.name, callArguments(item.object), "mistral"));
      });
      pos = arrayEnd;
      continue;
    }
    const head = /^([\w.\-]+)(?:\[CALL_ID\][\w\-]+)?\s*(?:\[ARGS\])?\s*(?=\{)/.exec(text.slice(at));
    if (!head) continue;
    const brace = at + head[0].length;
    const end = objectEnd(text, brace);
    const args = end < 0 ? null : readObject(text.slice(brace, end + 1));
    if (!args) continue;
    out.push(call(trigger, after(text, end + 1, /^\s*\[\/TOOL_CALLS\]/), head[1], args, "mistral"));
    pos = end + 1;
  }
  return out;
}

/** A bare rehearsal of Mistral's form, `NAME[ARGS]{json}`, outside code. */
function rehearsal(text) {
  const out = [];
  for (const head of text.matchAll(/(?<!\[CALL_ID\])\b([\w-]+)\[ARGS\]\s*(?=\{)/g)) {
    const brace = head.index + head[0].length;
    const end = objectEnd(text, brace);
    const args = end < 0 ? null : readObject(text.slice(brace, end + 1));
    if (args) out.push(call(head.index, end + 1, head[1], args, "rehearsal", { markerless: true }));
  }
  return out;
}

/** Calls of one envelope as spans: the first covers the envelope, the others are empty at its end. */
function envelope(found, start, end, dialect) {
  return found.map((item, index) => call(index === 0 ? start : end, end, item.name, item.args, dialect));
}

/** DeepSeek R1, V3, and V3.1: an envelope of calls, R1's arguments in a ```json fence, V3.1's after the separator. */
function deepseek(text) {
  const out = [];
  for (const open of text.matchAll(DEEPSEEK_OPEN)) {
    const bodyStart = open.index + open[0].length;
    const close = text.indexOf(DEEPSEEK_END, bodyStart);
    const body = text.slice(bodyStart, close < 0 ? text.length : close);
    const found = [];
    for (const r1 of body.matchAll(/function<｜tool▁sep｜>([\w.\-]+)\n```json\n/g)) {
      const brace = r1.index + r1[0].length;
      const end = objectEnd(body, brace);
      const args = end < 0 ? null : readObject(body.slice(brace, end + 1));
      if (args) found.push({ name: r1[1], args });
    }
    if (!found.length) {
      for (const sep of body.matchAll(/([\w.\-]+)\s*<｜tool▁sep｜>\s*(?=\{)/g)) {
        const brace = sep.index + sep[0].length;
        const end = objectEnd(body, brace);
        const args = end < 0 ? null : readObject(body.slice(brace, end + 1));
        if (args) found.push({ name: sep[1], args });
      }
    }
    out.push(...envelope(found, open.index, close < 0 ? text.length : close + DEEPSEEK_END.length, "deepseek"));
  }
  return out;
}

/** One Kimi call at its `<|tool_call_begin|>`: the name in its id, its arguments, and where it ends. */
function kimiCall(text, begin) {
  const idStart = begin + KIMI_CALL_BEGIN.length;
  const argAt = text.indexOf(KIMI_ARG_BEGIN, idStart);
  if (argAt < 0) return null;
  const id = /^(?:functions\.)?([\w.\-]+?)(?::\d+)?$/.exec(text.slice(idStart, argAt).trim());
  if (!id) return null;
  const brace = after(text, argAt + KIMI_ARG_BEGIN.length, /^\s*/);
  const end = text[brace] === "{" ? objectEnd(text, brace) : -1;
  const args = end < 0 ? null : readObject(text.slice(brace, end + 1));
  return args ? { name: id[1], args, end: after(text, end + 1, /^\s*<\|tool_call_end\|>/) } : null;
}

/** Kimi K2: `<|tool_calls_section_begin|><|tool_call_begin|>functions.NAME:0<|tool_call_argument_begin|>{…}<|tool_call_end|>…`. */
function kimi(text) {
  const out = [];
  const sections = [];
  for (const open of text.matchAll(/<\|tool_calls_section_begin\|>/g)) {
    const close = text.indexOf(KIMI_SECTION_END, open.index);
    sections.push([open.index, close < 0 ? text.length : close + KIMI_SECTION_END.length]);
  }
  for (const [start, end] of sections) {
    const found = [];
    for (const begin of text.slice(start, end).matchAll(/<\|tool_call_begin\|>/g)) {
      const read = kimiCall(text, start + begin.index);
      if (read) found.push(read);
    }
    out.push(...envelope(found, start, end, "kimi"));
  }
  for (const begin of text.matchAll(/<\|tool_call_begin\|>/g)) {
    if (sections.some(([s, e]) => s <= begin.index && begin.index < e)) continue;
    const read = kimiCall(text, begin.index);
    if (read) out.push(call(begin.index, read.end, read.name, read.args, "kimi"));
  }
  return out;
}

/** MiniMax M2: `<minimax:tool_call><invoke name="NAME"><parameter name="k">v</parameter></invoke></minimax:tool_call>`. */
function minimax(text) {
  const out = [];
  for (const open of text.matchAll(/<minimax:tool_call>/g)) {
    const close = text.indexOf(MINIMAX_CLOSE, open.index);
    const end = close < 0 ? text.length : close + MINIMAX_CLOSE.length;
    const block = text.slice(open.index, end);
    const invokes = [...block.matchAll(/<invoke\s+name="([\w.\-]+)">([\s\S]*?)(?:<\/invoke>|$)/g)];
    const found = invokes.map((invoke) => {
      const args = {};
      for (const param of invoke[2].matchAll(/<parameter\s+name="([\w.\-]+)">([\s\S]*?)(?:<\/parameter>|$)/g)) {
        const value = trimValue(param[2]);
        args[param[1]] = /^\s*[[{]/.test(value) ? (safeJson(value) ?? value) : value;
      }
      return { name: invoke[1], args };
    });
    out.push(...envelope(found, open.index, end, "minimax").map((item) => ({ ...item, textValues: true })));
  }
  return out;
}

/** LFM2: `<|tool_call_start|>[name(key='value', n=1), other()]<|tool_call_end|>`. */
function lfm(text) {
  const out = [];
  for (const open of text.matchAll(/<\|tool_call_start\|>/g)) {
    let i = after(text, open.index + LFM_START.length, /^\s*/);
    const list = text[i] === "[";
    if (list) i += 1;
    const found = [];
    for (;;) {
      i = after(text, i, /^[\s,]*/);
      const read = readPythonCall(text, i);
      if (!read) break;
      found.push(read);
      i = read.end;
    }
    if (!found.length) continue;
    let end = list ? after(text, i, /^\s*\]/) : i;
    end = after(text, end, /^\s*<\|tool_call_end\|>/);
    out.push(...envelope(found, open.index, end, "lfm"));
  }
  return out;
}

/**
 * A leading bare JSON call (`{"name": …, "arguments": …}`, Llama 3's markerless form), with calls joined by `;`,
 * and a leading code fence around it.
 */
function bareJson(text) {
  const out = [];
  const fence = /^\s*(`{3,})[\w+-]*[ \t]*\r?\n/.exec(text);
  let pos = after(text, fence ? fence[0].length : 0, /^\s*/);
  const firstStart = fence ? 0 : pos;
  for (let first = true; text[pos] === "{"; first = false) {
    const end = objectEnd(text, pos);
    if (end < 0) break;
    const object = readObject(text.slice(pos, end + 1));
    if (!isCallObject(object) || !("arguments" in object || "parameters" in object || "args" in object)) break;
    out.push(call(first ? firstStart : pos, end + 1, object.name, callArguments(object), "bare-json", { markerless: true }));
    pos = after(text, end + 1, /^\s*;?\s*/);
  }
  if (out.length && fence) {
    const closing = new RegExp(`^\\s*${fence[1]}[ \\t]*(?:\\n|$)`).exec(text.slice(out.at(-1).end));
    if (closing) out.at(-1).end += closing[0].length;
  }
  return out;
}

const WRAPPED = [hermes, functionXml, glm, gemma, pythonTag, mistral, deepseek, kimi, minimax, lfm];
const MARKERLESS = [bareJson, gemmaBare, rehearsal];

/**
 * Every tool call written in a text, in order, without overlaps: a candidate that starts inside an earlier one is
 * that call's data. A call that starts inside a thought or inline code is left out; a markerless one also inside a
 * fenced code block.
 * @param {string} text
 * @returns {TextCall[]}
 */
export function parseTextCalls(text) {
  if (typeof text !== "string" || !text) return [];
  const masks = maskedSpans(text);
  const candidates = [];
  for (const parse of WRAPPED) {
    for (const found of parse(text)) {
      if (inside(masks.think, found.start) || inside(masks.inline, found.start)) continue;
      candidates.push(found);
    }
  }
  for (const parse of MARKERLESS) {
    for (const found of parse(text)) {
      if (inside(masks.think, found.start) || inside(masks.inline, found.start)) continue;
      if (inside(masks.fenced, found.start) && found.dialect !== "bare-json") continue;
      candidates.push(found);
    }
  }
  candidates.sort((a, b) => a.start - b.start || b.end - a.end);
  const calls = [];
  let covered = -1;
  for (const found of candidates) {
    // The later calls of one envelope are empty spans at its end, which is not overlap.
    if (found.start < covered) continue;
    calls.push(found);
    covered = Math.max(covered, found.end);
  }
  return calls;
}

/**
 * A text with the given spans removed, and the whitespace their removal leaves at either edge trimmed.
 * @param {string} text
 * @param {{ start: number, end: number }[]} spans
 * @returns {string}
 */
export function withoutSpans(text, spans) {
  let out = "";
  let cursor = 0;
  for (const { start, end } of [...spans].sort((a, b) => a.start - b.start)) {
    if (start < cursor) {
      cursor = Math.max(cursor, end);
      continue;
    }
    out += text.slice(cursor, start);
    cursor = Math.max(cursor, end);
  }
  return out + text.slice(cursor);
}

