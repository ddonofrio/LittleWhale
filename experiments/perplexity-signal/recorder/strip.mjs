// What the client is given: the reply without the recorder's data. An event or a body with nothing to remove keeps its
// exact bytes.

import { EventSplitter, dataOf, parsed } from "./sse.mjs";

/** Removes every `lwie_` key inside `value`. Returns whether there was one. */
function dropKeys(value) {
  if (!value || typeof value !== "object") return false;
  let changed = false;
  for (const key of Object.keys(value)) {
    if (!Array.isArray(value) && key.startsWith("lwie_")) {
      delete value[key];
      changed = true;
    } else changed = dropKeys(value[key]) || changed;
  }
  return changed;
}

/**
 * Removes the experiment's data from a reply or a chunk. Returns what it removed: `records`, which include the usage of
 * a stream that the recorder asked for, or any `keys`.
 */
function clean(value, { keepLogprobs, dropUsage }) {
  if (!value || typeof value !== "object") return { records: false, keys: false };
  let records = "lwie_prompt_logprobs" in value || "lwie_sampling" in value;
  if (dropUsage && "usage" in value) {
    delete value.usage;
    records = true;
  }
  if (!keepLogprobs && Array.isArray(value.choices)) {
    for (const choice of value.choices) {
      if (!choice?.logprobs) continue;
      choice.logprobs = null;
      records = true;
    }
  }
  return { records, keys: dropKeys(value) };
}

/** Whether a cleaned chunk still says something: a delta, a finish reason, usage or an error. */
const says = (chunk) =>
  Boolean(chunk.usage || chunk.error) ||
  (chunk.choices ?? []).some((choice) => choice.logprobs || choice.finish_reason || Object.keys(choice.delta ?? {}).length);

/**
 * A streamed reply on its way to the client. `keepLogprobs` leaves the log-probabilities a client asked for itself, and
 * `dropUsage` removes the usage that only the recorder asked for.
 */
export class ReplyStream {
  #events = new EventSplitter();
  #options;
  /** Whether `[DONE]` has gone by. */
  done = false;

  constructor({ keepLogprobs = false, dropUsage = false } = {}) {
    this.#options = { keepLogprobs, dropUsage };
  }

  /** @param {Buffer} bytes @returns {Buffer[]} what to send now */
  push(bytes) {
    return this.#events.push(bytes).flatMap((event) => this.#event(event));
  }

  /** What to send when the stream ends: an unfinished event, unless it holds the recorder's data. */
  end() {
    const rest = this.#events.rest();
    if (!rest.length) return [];
    if (parsed(dataOf(rest) ?? "") !== undefined) return this.#event(rest);
    return /"lwie_|"logprobs":\s*\{/.test(rest.toString("utf8")) || (this.#options.dropUsage && /"usage"/.test(rest.toString("utf8"))) ? [] : [rest];
  }

  #event(event) {
    const data = dataOf(event);
    if (data === null) return [event];
    if (data === "[DONE]") this.done = true;
    const chunk = parsed(data);
    const removed = clean(chunk, this.#options);
    if (!removed.records && !removed.keys) return [event];
    if (removed.records && !says(chunk)) return [];
    const text = event.toString("utf8");
    const eol = text.includes("\r\n") ? "\r\n" : "\n";
    const others = text.split(/\r?\n/).filter((line) => line && !line.startsWith("data:"));
    return [Buffer.from([...others, `data: ${JSON.stringify(chunk)}`, "", ""].join(eol))];
  }
}

/** A reply that is not streamed, without the recorder's data. */
export function cleanBody(bytes, { keepLogprobs = false } = {}) {
  const body = parsed(bytes.toString("utf8"));
  const removed = clean(body, { keepLogprobs, dropUsage: false });
  return removed.records || removed.keys ? Buffer.from(JSON.stringify(body)) : bytes;
}
