// One step's reply joined from several attempts: the attempt that was cut, then each continuation, streamed to the
// runtime as one reply. Each attempt's blocks keep their order under new indexes after the blocks before them, so
// the session logs one assistant message holding the cut thought or answer and what followed it; the usage and the
// finish are the last attempt's. What to do at each attempt's end is the caller's (`next`); this module only joins.

/**
 * What a step has written so far, every attempt joined.
 * @typedef {{ text: string, reasoning: string, calls: number }} Output
 */

/**
 * A finish chunk without the adapter's replay metadata, whose per-block entries describe one attempt's blocks only.
 * @param {{ type: "finish", reason: object, replayState?: unknown }} finish
 * @returns {{ type: "finish", reason: object }}
 */
export function withoutReplay(finish) {
  const { replayState: _replay, ...rest } = finish;
  return rest;
}

/**
 * Join the attempts of one step into one chunk stream.
 * @param {AsyncIterable<object>} first  the step's own stream
 * @param {(end: { finish: object, usage: object | null, output: Output, attempt: number }) => Promise<AsyncIterable<object> | null> | AsyncIterable<object> | null} next
 *   called when an attempt finishes, with its finish chunk, its usage, and what the step wrote so far; returns the
 *   next attempt's stream, or null to end the step with this attempt's finish
 * @returns {AsyncGenerator<object>}
 */
export async function* joinAttempts(first, next) {
  /** @type {Output} */
  const output = { text: "", reasoning: "", calls: 0 };
  let attempt = first;
  let free = 0;
  for (let number = 1; ; number += 1) {
    /** This attempt's block indexes → the joined stream's. */
    const indexes = new Map();
    const calls = new Set();
    let usage = null;
    let finish = null;
    for await (const chunk of attempt) {
      if (chunk?.type === "usage") {
        usage = chunk;
        continue;
      }
      if (chunk?.type === "finish") {
        finish = chunk;
        continue;
      }
      if (typeof chunk?.index !== "number") {
        yield chunk;
        continue;
      }
      if (!indexes.has(chunk.index)) indexes.set(chunk.index, free++);
      const index = indexes.get(chunk.index);
      if (chunk.type === "text-delta") output.text += chunk.text ?? "";
      else if (chunk.type === "reasoning-delta") output.reasoning += chunk.text ?? "";
      else if (chunk.type === "tool-call-delta" || (chunk.type === "block-start" && chunk.blockType === "tool-call")) {
        if (!calls.has(index)) {
          calls.add(index);
          output.calls += 1;
        }
      }
      yield { ...chunk, index };
    }
    const following = finish ? await next({ finish, usage: usage?.usage ?? null, output: { ...output }, attempt: number }) : null;
    if (!following) {
      if (usage) yield usage;
      if (finish) yield number > 1 ? withoutReplay(finish) : finish;
      return;
    }
    attempt = following;
  }
}
