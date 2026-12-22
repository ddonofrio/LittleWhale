import assert from "node:assert/strict";
import { test } from "node:test";
import { beginningOf, excerptOf, isCutByRead, isLong, lengthsOf, MAX_LINE_BYTES, positionArgs, positionsOf, READ_LINE_CHARS } from "./long-lines.mjs";

/** A long line with words at places, and those places as matches. */
function lineWith(length, words, filler = ".") {
  let line = "";
  const matches = [];
  for (const [at, word] of words) {
    line = line.padEnd(at, filler);
    matches.push({ start: Buffer.byteLength(line), end: Buffer.byteLength(line + word) });
    line += word;
  }
  return { line: line.padEnd(length, filler), matches };
}

test("a line is long past the bytes a grep result shows of one", () => {
  assert.equal(isLong("x".repeat(MAX_LINE_BYTES)), false);
  assert.equal(isLong("x".repeat(MAX_LINE_BYTES + 1)), true);
  assert.equal(isLong("ñ".repeat(MAX_LINE_BYTES / 2 + 1)), true);
});

test("a match far into a line is shown with the text around it, the length of the line, and marks where it was cut", () => {
  const { line, matches } = lineWith(100_000, [[60_000, "NEEDLE"]]);
  const text = excerptOf(line, matches);
  assert.match(text, /^\[a line of 100000 characters, cut to the text around its match\] \[\.\.\.\] \.{800,}NEEDLE\.{800,} \[\.\.\.\]$/);
  assert.ok(Buffer.byteLength(text) <= MAX_LINE_BYTES);
});

test("several matches far apart are each shown, and the ends of the line have no mark", () => {
  const { line, matches } = lineWith(50_006, [[0, "FIRST"], [25_000, "SECOND"], [50_000, "THIRD!"]]);
  const text = excerptOf(line, matches);
  assert.match(text, /^\[a line of 50006 characters, cut to the text around its 3 matches\] FIRST\.+ \[\.\.\.\] \.+SECOND\.+ \[\.\.\.\] \.+THIRD!$/);
  assert.ok(Buffer.byteLength(text) <= MAX_LINE_BYTES);
});

test("matches that do not all fit are counted, and the first ones shown", () => {
  const { line, matches } = lineWith(200_000, Array.from({ length: 40 }, (_, index) => [index * 5000, `N${String(index).padStart(2, "0")}`]));
  const text = excerptOf(line, matches);
  const [, shown] = /around the first (\d+) of its 40 matches; a narrower pattern shows others\]/.exec(text);
  assert.ok(Number(shown) >= 8, text.slice(0, 200));
  assert.equal(text.match(/N\d\d/g).length, Number(shown));
  assert.ok(Buffer.byteLength(text) <= MAX_LINE_BYTES);
});

test("matches near each other share one piece", () => {
  const { line, matches } = lineWith(10_000, [[5000, "ONE"], [5010, "TWO"]]);
  assert.equal(excerptOf(line, matches).split("[...]").length, 3);
});

test("a match that takes in the whole line keeps its start, and a piece never splits a character", () => {
  const whole = "ñ€😀".repeat(3000);
  assert.ok(Buffer.byteLength(excerptOf(whole, [{ start: 0, end: Buffer.byteLength(whole) }])) <= MAX_LINE_BYTES);
  for (const shift of [0, 1, 2, 3, 4]) {
    const { line, matches } = lineWith(9000, [[4000 + shift, "NEEDLE"]], "€");
    const text = excerptOf(line, matches);
    assert.doesNotMatch(text, /\ufffd/);
    assert.match(text, /€NEEDLE€/);
    assert.ok(Buffer.byteLength(text) <= MAX_LINE_BYTES);
  }
});

test("positions are read from ripgrep's records, by line", () => {
  assert.deepEqual(positionArgs("-a"), ["--json", "--text", "--regexp=-a", "--", "-"]);
  const record = (line_number, submatches) => JSON.stringify({ type: "match", data: { line_number, submatches } });
  const output = `${JSON.stringify({ type: "begin", data: {} })}\n${record(2, [{ match: { text: "a" }, start: 3, end: 4 }])}\n${JSON.stringify({ type: "summary", data: {} })}\n`;
  assert.deepEqual([...positionsOf(output)], [[2, [{ start: 3, end: 4 }]]]);
});

/** A line as `read` gives it when it cut it. */
const cutLine = (start) => `${start}... (line truncated to 2000 chars)`;

test("a line read cut is known by its length and its ending, and a line of the file with the same ending is not", () => {
  assert.equal(isCutByRead(cutLine("x".repeat(READ_LINE_CHARS))), true);
  assert.equal(isCutByRead("x".repeat(READ_LINE_CHARS)), false);
  assert.equal(isCutByRead(cutLine("a log that says")), false);
});

test("a cut line shows its beginning, how long it is, and that grep shows the text around a match in it", () => {
  const start = "x".repeat(READ_LINE_CHARS);
  assert.equal(beginningOf(cutLine(start), 812_345, true), `${start} [...] [the first 2000 of this line's 812345 characters; grep with a pattern shows the text around each match in it]`);
});

test("a cut line does not name grep to an agent that lacks it", () => {
  const start = "x".repeat(READ_LINE_CHARS);
  assert.equal(beginningOf(cutLine(start), 812_345, false), `${start} [...] [the first 2000 of this line's 812345 characters]`);
});

test("the lengths of lines are counted across chunks, without their line ends", async () => {
  const chunks = ["ab", "c\r", "\n", "\nlong", "er\nlast"];
  assert.deepEqual([...(await lengthsOf(chunks, [1, 2, 3, 4]))], [[1, 3], [2, 0], [3, 6], [4, 4]]);
});

test("counting stops at the last line asked for, and a line the text does not have is left out", async () => {
  let taken = 0;
  function* chunks() {
    for (const chunk of ["one\n", "two\n", "three\n"]) {
      taken += 1;
      yield chunk;
    }
  }
  assert.deepEqual([...(await lengthsOf(chunks(), [1]))], [[1, 3]]);
  assert.equal(taken, 1);
  assert.deepEqual([...(await lengthsOf(["one\n"], [1, 2]))], [[1, 3]]);
});
