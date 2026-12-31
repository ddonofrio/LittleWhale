// Server-sent events as bytes: splitting a stream into its events, whatever the pieces it arrives in, and reading the
// data of one. Lines end in LF or CRLF.

const LF = 10;
const CR = 13;

/** Splits a byte stream into events, each with the blank line that ends it. Joined, the events are the stream. */
export class EventSplitter {
  #pieces = [];
  /** Bytes of the current line so far, a final CR left out. */
  #line = 0;

  /** @param {Buffer} bytes @returns {Buffer[]} the events that these bytes complete */
  push(bytes) {
    const events = [];
    let start = 0;
    for (let at = 0; at < bytes.length; at += 1) {
      if (bytes[at] === LF) {
        if (this.#line === 0) {
          events.push(Buffer.concat([...this.#pieces, bytes.subarray(start, at + 1)]));
          this.#pieces = [];
          start = at + 1;
        }
        this.#line = 0;
      } else if (bytes[at] !== CR) this.#line += 1;
    }
    if (start < bytes.length) this.#pieces.push(Buffer.from(bytes.subarray(start)));
    return events;
  }

  /** The bytes after the last whole event, empty when the stream ended with one. */
  rest() {
    return Buffer.concat(this.#pieces);
  }
}

/** The data of an event, its `data:` lines joined, or null when it has none, as a comment. */
export function dataOf(event) {
  const lines = event.toString("utf8").split(/\r?\n/).filter((line) => line.startsWith("data:"));
  return lines.length ? lines.map((line) => line.slice(5).replace(/^ /, "")).join("\n") : null;
}

/** The value of a JSON text, or undefined when it is not JSON. */
export function parsed(text) {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}
