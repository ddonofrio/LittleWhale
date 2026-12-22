// What a `grep` result shows of a very long line, as plain functions: the text around its matches, within the budget
// one line has, instead of the line's start, where the match may not be. A data file written on one line is the usual
// case. The positions come from ripgrep itself (`positionArgs`, `positionsOf`), since a JavaScript regular expression
// does not read every pattern as ripgrep does. It runs no process: plugin.mjs does, and gives the tool the lines.

/**
 * The bytes a line may take in a grep result: `tool-fs-search`'s default `grepMaxLineBytes`, past which it keeps the
 * line's start. An excerpt never passes it, so the tool shows the excerpt whole.
 */
export const MAX_LINE_BYTES = 2000;

/** The bytes kept free for the note that opens an excerpt; its longest wording, with big numbers, takes under 170. */
const NOTE_BYTES = 200;

/** The least shown on each side of a match, in bytes: enough for a few fields of a data file around it. */
const LEAST_SIDE = 80;

/** The most shown of the matched text itself, in bytes, for a pattern that takes in much of the line. */
const MOST_OF_A_MATCH = 200;

/** Stands where text of the line is left out. */
const CUT = "[...]";

/** The bytes a cut takes between two pieces, with its spaces. */
const CUT_BYTES = Buffer.byteLength(` ${CUT} `);

/**
 * Whether a line is longer than a grep result shows of one.
 * @param {string} line
 * @returns {boolean}
 */
export const isLong = (line) => Buffer.byteLength(line) > MAX_LINE_BYTES;

/**
 * The ripgrep arguments that give the positions of a pattern in the lines on its standard input.
 * @param {string} pattern  as the grep call gives it
 * @returns {string[]}
 */
export function positionArgs(pattern) {
  return ["--json", "--text", `--regexp=${pattern}`, "--", "-"];
}

/**
 * The matches of each line, from ripgrep's `--json` output.
 * @param {string} output
 * @returns {Map<number, { start: number, end: number }[]>}  by line number, from 1; offsets in bytes
 */
export function positionsOf(output) {
  const found = new Map();
  for (const record of output.split("\n").filter(Boolean).map((line) => JSON.parse(line))) {
    if (record.type === "match") found.set(record.data.line_number, record.data.submatches.map(({ start, end }) => ({ start, end })));
  }
  return found;
}

/** The pieces of a line of `length` bytes that hold these matches with `side` bytes around each, joined where they meet. */
function piecesAround(matches, side, length) {
  const pieces = [];
  for (const { start, end } of matches) {
    const from = Math.max(0, start - side);
    const to = Math.min(length, Math.min(end, start + MOST_OF_A_MATCH) + side);
    const last = pieces.at(-1);
    if (last && from <= last.to + CUT_BYTES) last.to = Math.max(last.to, to);
    else pieces.push({ from, to });
  }
  return pieces;
}

/** The bytes some pieces take, with a cut before, between, and after them. */
const sizeOf = (pieces) => pieces.reduce((sum, { from, to }) => sum + to - from + CUT_BYTES, CUT_BYTES);

/** The largest whole number from `low` to `high` that fits; `low` when none does. */
function largest(low, high, fits) {
  let [least, most] = [low, high];
  while (least < most) {
    const middle = Math.ceil((least + most) / 2);
    if (fits(middle)) least = middle;
    else most = middle - 1;
  }
  return least;
}

/**
 * The part of a long line a grep result shows: how long the line is, then the text around as many of its matches as
 * fit, from the first, with a mark where text is left out.
 * @param {string} line
 * @param {{ start: number, end: number }[]} matches  in order, in bytes; one at least
 * @returns {string}  at most MAX_LINE_BYTES bytes
 */
export function excerptOf(line, matches) {
  const bytes = Buffer.from(line);
  const budget = MAX_LINE_BYTES - NOTE_BYTES;
  const count = largest(1, matches.length, (some) => sizeOf(piecesAround(matches.slice(0, some), LEAST_SIDE, bytes.length)) <= budget);
  const shown = matches.slice(0, count);
  const side = largest(LEAST_SIDE, budget, (wide) => sizeOf(piecesAround(shown, wide, bytes.length)) <= budget);
  // A piece starts and ends between characters: a UTF-8 continuation byte is left with the text cut away.
  const inside = (at) => at < bytes.length && (bytes[at] & 0xc0) === 0x80;
  const pieces = piecesAround(shown, side, bytes.length).map(({ from, to }) => {
    while (inside(from)) from += 1;
    while (inside(to)) to -= 1;
    return { from, to };
  });
  const around = count < matches.length
    ? `the text around the first ${count} of its ${matches.length} matches; a narrower pattern shows others`
    : `the text around its ${count === 1 ? "match" : `${count} matches`}`;
  const text = pieces.map(({ from, to }) => bytes.toString("utf8", from, to)).join(` ${CUT} `);
  return `[a line of ${line.length} characters, cut to ${around}] ${pieces[0].from > 0 ? `${CUT} ` : ""}${text}${pieces.at(-1).to < bytes.length ? ` ${CUT}` : ""}`;
}
