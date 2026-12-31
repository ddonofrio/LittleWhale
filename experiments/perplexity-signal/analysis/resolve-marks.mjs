// Turns an annotator's marks, which quote text of the blind bundle, into events with token spans. It reads the tokens'
// bytes and positions from the records, and prints no value.

import { basename, join } from "node:path";
import { blocksOf } from "./blind-bundle.mjs";
import { faultsOf } from "./events.mjs";
import { generatedOf, joinTokens, locateMessages, openRun, promptOf, readLines, replayOf, runScript, writeLines } from "./records.mjs";

/** The tokens a block's text stands in: `{request, joined, from, to, number}`, `number` giving a token's own number. */
function placeOf(run, block, request) {
  if (block.side === "generated") {
    if (!block.tokens) throw new Error(`${block.id} has no token records: the reply was cut`);
    const joined = joinTokens(generatedOf(request));
    return { request, joined, from: joined.starts[block.tokens[0]], to: joined.starts[block.tokens[1]], number: (index) => index };
  }
  const source = replayOf(run, request);
  if (!source) throw new Error(`${block.id} was not replayed: its tokens have no records`);
  const tokens = promptOf(source);
  const joined = joinTokens(tokens);
  const place = locateMessages(source.body.messages, joined).get(block.message);
  if (!place) throw new Error(`${block.id} was not found in the prompt of request ${source.n}`);
  return { request: source, joined, ...place, number: (index) => tokens[index].position };
}

function find(joined, text, from, to, what) {
  const at = joined.bytes.indexOf(text, from);
  if (!text || at < 0 || at + Buffer.byteLength(text) > to) throw new Error(`${what} is not in the block: ${JSON.stringify(text)}`);
  return at;
}

/** The byte where the quote starts: its only occurrence, or the one the mark names. */
function quoteStart(joined, mark, from, to) {
  const found = [];
  for (let at = joined.bytes.indexOf(mark.quote, from); at >= 0 && at + Buffer.byteLength(mark.quote) <= to; at = joined.bytes.indexOf(mark.quote, at + 1)) found.push(at);
  if (!found.length) throw new Error(`the quote is not in the block: ${JSON.stringify(mark.quote)}`);
  if (found.length > 1 && !mark.occurrence) throw new Error(`the quote stands ${found.length} times in the block; name the occurrence`);
  const at = found[(mark.occurrence ?? 1) - 1];
  if (at === undefined) throw new Error(`the quote stands only ${found.length} times in the block`);
  return at;
}

const FIELDS = ["block", "type", "quote", "through", "occurrence", "first_wrong", "reason"];

export function resolveMark(run, mark, annotator) {
  const unknown = Object.keys(mark).filter((field) => !FIELDS.includes(field));
  if (unknown.length) throw new Error(`unknown field ${unknown.join(", ")}`);
  const request = run.byNumber.get(Number(String(mark.block).split(":")[0]));
  const block = request && blocksOf(request).find((other) => other.id === mark.block);
  if (!block) throw new Error(`no block ${mark.block}`);
  const place = placeOf(run, block, request);
  let { from, to } = place;
  if (mark.quote) {
    from = quoteStart(place.joined, mark, from, to);
    const last = mark.through ? find(place.joined, mark.through, from, to, "through") : from;
    to = last + Buffer.byteLength(mark.through ?? mark.quote);
  }
  const span = place.joined.span(from, to);
  const wrong = mark.first_wrong ? place.joined.tokenAt(find(place.joined, mark.first_wrong, from, to, "first_wrong")) : null;
  const number = place.number;
  return {
    run: run.name, request: place.request.n, agent: place.request.agent, side: block.side,
    start: number(span.start), end: number(span.end - 1) + 1, first_wrong: wrong === null ? null : number(wrong),
    type: mark.type, reason: mark.reason, annotator,
  };
}

export function resolveMarks(run, marks, annotator) {
  const faults = [];
  const events = marks.flatMap((mark, index) => {
    try {
      return [resolveMark(run, mark, annotator)];
    } catch (error) {
      faults.push(`mark ${index + 1}: ${error.message}`);
      return [];
    }
  });
  faults.push(...faultsOf(run, events));
  if (faults.length) throw new Error(faults.join("\n"));
  return events;
}

await runScript(import.meta.url, "<batch>/run-N <annotator> <marks.jsonl> <markings folder>", 4, (folder, annotator, marks, markings) => {
  const run = openRun(folder);
  writeLines(join(markings, `${basename(folder)}.${annotator}.events.jsonl`), resolveMarks(run, readLines(marks), annotator));
});
