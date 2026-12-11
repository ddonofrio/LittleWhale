// The stream holder of the text-tool-calls feature: it takes an answer's text as it streams and gives back what may
// go to the client at once, holding back only what could still be a tool call written as text. From the first
// marker of a call outside a thought or inline code it holds the rest of the answer; before that it holds only a
// tail that could still grow into a marker (at most 32 characters), or a leading JSON object that could be a bare
// call (at most 16 KiB). At the end it parses the whole text and returns the calls and the text still to send.
//
// Ported from Unsloth Studio (AGPL-3.0, commit 2453070): studio/backend/core/inference/tool_call_parser.py
// (`TOOL_XML_SIGNALS`, `StreamingMarkupStripper` and its `_MAX_BUFFER_CHARS` and `_MAX_BARE_JSON_BUFFER`).
import { maskedSpans, parseTextCalls } from "./parse.mjs";
import { promotable } from "./rules.mjs";

/** Markers that start a tool call in every dialect with a marker (Unsloth Studio's `TOOL_XML_SIGNALS`). */
export const SIGNALS = [
  "<tool_call>", "<function=", '<function name="', "<|python_tag|>", "[TOOL_CALLS]", "<|tool_call>", "[ARGS]",
  "<｜tool▁calls▁begin｜>", "<｜tool▁call▁begin｜>", "<｜tool_calls_begin｜>", "<｜tool▁calls｜>", "<｜tool calls begin｜>", "<｜tool\\_calls\\_begin｜>",
  "<|tool_calls_section_begin|>", "<|tool_call_begin|>", "<|content_invoke_tool_json|>", "<minimax:tool_call>", "<|tool_call_start|>",
];

/** The longest tail held back while it could still grow into a marker (Unsloth Studio's `_MAX_BUFFER_CHARS`). */
export const MAX_PARTIAL = 32;

/** The longest leading JSON object held back while it could be a bare call (Unsloth Studio's `_MAX_BARE_JSON_BUFFER`). */
export const MAX_BARE_JSON = 16384;

const inside = (spans, pos) => spans.some(([start, end]) => start <= pos && pos < end);

/**
 * A holder for one answer.
 * @param {{ offered: Set<string>, markerless: string[] }} input  the tools the request offers; those a markerless
 *   form may call
 * @returns {{ feed(text: string): string, flush(): string, finish(): { calls: import("./parse.mjs").TextCall[], rest: string, text: string } }}
 *   `feed` takes the next piece and returns what may be sent; `flush` returns everything held, unparsed; `finish`
 *   parses the whole answer and returns the calls to make and the held text without their markup
 */
export function createHolder({ offered, markerless }) {
  let text = "";
  let sent = 0;

  /** The first marker at or after `from` that starts outside a thought and inline code, or -1. */
  function firstSignal(from) {
    let masks = null;
    const positions = [];
    for (const signal of SIGNALS) {
      for (let at = text.indexOf(signal, from); at >= 0; at = text.indexOf(signal, at + 1)) {
        if (signal !== "[ARGS]") positions.push(at);
        // A bare `NAME[ARGS]` is a call only when NAME may be called that way; `[TOOL_CALLS]` opens the others.
        else if (markerless.includes(text.slice(wordStart(at), at))) positions.push(Math.max(from, wordStart(at)));
      }
    }
    if (markerless.length) {
      for (const match of text.slice(from).matchAll(/(?<=^|\n)[ \t]*call\s*:\s*([\w.\-]+)\s*\{/g)) if (markerless.includes(match[1])) positions.push(from + match.index);
    }
    for (const at of positions.sort((a, b) => a - b)) {
      masks ??= maskedSpans(text);
      if (!inside(masks.think, at) && !inside(masks.inline, at)) return at;
    }
    return -1;
  }

  /** The start of the name before an `[ARGS]` marker at `at`. */
  function wordStart(at) {
    let start = at;
    while (start > 0 && /[\w-]/.test(text[start - 1])) start -= 1;
    return start;
  }

  /** How many characters at the end could still grow into a marker. */
  function partialTail() {
    let keep = 0;
    for (const signal of SIGNALS) {
      for (let k = Math.min(signal.length - 1, text.length); k > keep; k -= 1) {
        if (text.endsWith(signal.slice(0, k))) {
          keep = k;
          break;
        }
      }
    }
    if (markerless.length) {
      const word = /[\w-]+(?:\[(?:A(?:R(?:G(?:S\]?)?)?)?)?)?$/.exec(text);
      if (word && markerless.some((name) => name.startsWith(word[0].replace(/\[.*$/, "")) || word[0].startsWith(`${name}[`))) keep = Math.max(keep, word[0].length);
      const gemma = /(?:^|\n)[ \t]*c(?:a(?:l(?:l(?:\s*:\s*[\w.\-]*\s*)?)?)?)?$/.exec(text);
      if (gemma) keep = Math.max(keep, gemma[0].length - (gemma[0].startsWith("\n") ? 1 : 0));
    }
    return Math.min(keep, MAX_PARTIAL);
  }

  /** Whether the answer so far may still be a bare JSON call: nothing but a JSON object, or a fence opening one. */
  function leadingJson() {
    if (!markerless.length || sent > 0 || text.length > MAX_BARE_JSON) return false;
    const head = text.trimStart();
    if (!head) return true;
    if (/^`{1,3}$/.test(head) || /^`{3,}[\w+-]*[ \t]*$/.test(head)) return true;
    const body = head.replace(/^`{3,}[\w+-]*[ \t]*\r?\n\s*/, "");
    if (!body) return true;
    if (body[0] !== "{") return false;
    const calls = parseTextCalls(text).filter((found) => found.dialect === "bare-json");
    if (!calls.length) return !closed(body);
    return calls.some((found) => promotable(found, offered));
  }

  /** Whether a text starting with `{` has closed its first object. */
  function closed(body) {
    let depth = 0;
    let string = false;
    for (let i = 0; i < body.length; i += 1) {
      const c = body[i];
      if (string) {
        if (c === "\\") i += 1;
        else if (c === '"') string = false;
      } else if (c === '"') string = true;
      else if (c === "{") depth += 1;
      else if (c === "}" && --depth === 0) return true;
    }
    return false;
  }

  return {
    feed(piece) {
      text += piece;
      if (leadingJson()) return "";
      const signal = firstSignal(sent);
      let until = signal >= 0 ? signal : text.length - partialTail();
      // Whitespace at the edge waits too: it goes with the prose after it, or away with a call's markup.
      while (until > sent && /\s/.test(text[until - 1])) until -= 1;
      if (until <= sent) return "";
      const out = text.slice(sent, until);
      sent = until;
      return out;
    },
    flush() {
      const out = text.slice(sent);
      sent = text.length;
      return out;
    },
    finish() {
      const calls = parseTextCalls(text).filter((found) => promotable(found, offered) && found.end > sent);
      let rest = "";
      let cursor = sent;
      for (const found of calls) {
        if (found.start > cursor) rest += text.slice(cursor, found.start);
        cursor = Math.max(cursor, found.end);
      }
      rest += text.slice(cursor);
      if (calls.length) rest = sent === 0 ? rest.trim() : rest.trimEnd();
      sent = text.length;
      return { calls, rest, text };
    },
  };
}
