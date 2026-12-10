// Server-sent events, read and written as the WHATWG HTML standard defines them ("Server-sent events", "Parsing an
// event stream"). The reader turns pieces of a stream, cut anywhere, into events and comments; the writer turns
// them back into text. Neither knows what the data means: parsing JSON, and what to do with `[DONE]`, is the
// caller's job. Both are plain functions with no I/O.

/**
 * One item of an event stream: an event, or a comment line.
 * @typedef {{type: "event", event: string | null, data: string, id: string | null, retry: number | null}
 *   | {type: "comment", text: string}} StreamItem
 */

/**
 * A reader that keeps the part of a line not yet ended between pushes.
 * @returns {{push: (piece: string | Uint8Array) => StreamItem[], end: () => StreamItem[]}}
 *   `push` takes the next piece (bytes are decoded as UTF-8) and returns the items it completed; `end` returns
 *   what was left, including an event the stream did not end with a blank line.
 */
export function createEventReader() {
  const decoder = new TextDecoder("utf-8");
  let buffer = "";
  let started = false;
  let skipLineFeed = false;
  let data = [];
  let event = null;
  let id = null;
  let retry = null;

  function dispatch(out) {
    if (data.length) out.push({ type: "event", event, data: data.join("\n"), id, retry });
    data = [];
    event = null;
    id = null;
    retry = null;
  }

  function line(text, out) {
    if (text === "") return dispatch(out);
    if (text.startsWith(":")) return out.push({ type: "comment", text: text.slice(1) });
    const colon = text.indexOf(":");
    const field = colon < 0 ? text : text.slice(0, colon);
    let value = colon < 0 ? "" : text.slice(colon + 1);
    if (value.startsWith(" ")) value = value.slice(1);
    if (field === "data") data.push(value);
    else if (field === "event") event = value;
    else if (field === "id" && !value.includes("\0")) id = value;
    else if (field === "retry" && /^\d+$/.test(value)) retry = Number(value);
  }

  function consume(text, out) {
    if (!started && text.length) {
      started = true;
      if (text.startsWith("﻿")) text = text.slice(1);
    }
    if (skipLineFeed && text.length) {
      if (text.startsWith("\n")) text = text.slice(1);
      skipLineFeed = false;
    }
    buffer += text;
    let start = 0;
    for (let index = 0; index < buffer.length; index++) {
      const character = buffer[index];
      if (character !== "\n" && character !== "\r") continue;
      line(buffer.slice(start, index), out);
      if (character === "\r") {
        if (index + 1 < buffer.length) {
          if (buffer[index + 1] === "\n") index++;
        } else {
          skipLineFeed = true;
        }
      }
      start = index + 1;
    }
    buffer = buffer.slice(start);
  }

  return {
    push(piece) {
      const out = [];
      consume(typeof piece === "string" ? piece : decoder.decode(piece, { stream: true }), out);
      return out;
    },
    end() {
      const out = [];
      consume(decoder.decode(), out);
      if (buffer) line(buffer, out);
      buffer = "";
      dispatch(out);
      return out;
    },
  };
}

/** The line that ends an OpenAI-style stream. */
export const DONE = "data: [DONE]\n\n";

/**
 * An event as text: its fields, its data one `data:` line per line, and the blank line that ends it.
 * @param {{event?: string | null, data: string, id?: string | null, retry?: number | null}} item
 * @returns {string}
 */
export function formatEvent(item) {
  let text = "";
  if (item.event != null) text += `event: ${item.event}\n`;
  if (item.id != null) text += `id: ${item.id}\n`;
  if (item.retry != null) text += `retry: ${item.retry}\n`;
  for (const part of item.data.split(/\r\n|\r|\n/)) text += `data: ${part}\n`;
  return `${text}\n`;
}

/**
 * A payload as one event: its JSON on a single `data:` line.
 * @param {unknown} payload
 * @returns {string}
 */
export function formatData(payload) {
  return `data: ${JSON.stringify(payload)}\n\n`;
}

/**
 * A comment line, followed by a blank line so it is flushed as an event would be.
 * @param {string} text  what follows the colon, as the reader gives it
 * @returns {string}
 */
export function formatComment(text) {
  return `:${text.replace(/[\r\n]/g, " ")}\n\n`;
}
