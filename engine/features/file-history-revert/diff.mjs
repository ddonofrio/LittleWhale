// Line diffs for the file-history-revert feature, as plain functions: the lines added and removed between two texts
// (Myers' O(ND) algorithm), and the unified diff a client shows. A text with a NUL byte is binary and is not
// diffed. It reads no file; the store gives it the texts.

/** Lines of context around each change in a unified diff, as `diff -u` and Kilo Code's patches have. */
export const CONTEXT_LINES = 3;

/**
 * Edits past which two texts are not diffed line by line: the change is reported as every old line removed and
 * every new line added. Myers' algorithm keeps one row per edit, so this bounds its memory.
 */
export const MAX_EDITS = 4000;

/** Longest unified diff served to a client, in characters: Kilo Code's cap on a served diff (256 KiB). */
export const MAX_DIFF_CHARS = 256 * 1024;

/** The line that ends a cut diff. */
export const DIFF_CUT_TEXT = "\\ The diff is longer than 262144 characters and was cut here.";

/**
 * Whether a text holds binary content, as git judges it: a NUL byte.
 * @param {string | null} text
 * @returns {boolean}
 */
export function isBinary(text) {
  return typeof text === "string" && text.includes("\u0000");
}

/**
 * A text's lines, without their line ends; an empty text has none, and a final line end opens no line.
 * @param {string | null} text
 * @returns {string[]}
 */
export function linesOf(text) {
  if (!text) return [];
  const lines = text.split("\n");
  if (lines.at(-1) === "") lines.pop();
  return lines;
}

/**
 * The edit script between two lists of lines: each line kept, removed, or added, in order.
 * @param {string[]} a  the old lines
 * @param {string[]} b  the new lines
 * @returns {{ op: " " | "-" | "+", line: string }[]}
 */
export function editScript(a, b) {
  const n = a.length;
  const m = b.length;
  const max = n + m;
  const offset = max + 1;
  let v = new Int32Array(2 * max + 3);
  const trace = [];
  let found = -1;
  for (let d = 0; d <= Math.min(max, MAX_EDITS); d++) {
    trace.push(v.slice());
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && v[offset + k - 1] < v[offset + k + 1]) ? v[offset + k + 1] : v[offset + k - 1] + 1;
      let y = x - k;
      while (x < n && y < m && a[x] === b[y]) {
        x++;
        y++;
      }
      v[offset + k] = x;
      if (x >= n && y >= m) {
        found = d;
        break;
      }
    }
    if (found >= 0) break;
  }
  if (found < 0) return [...a.map((line) => ({ op: "-", line })), ...b.map((line) => ({ op: "+", line }))];
  // Walk the trace back from the end, one edit per row.
  const script = [];
  let x = n;
  let y = m;
  for (let d = found; d >= 0; d--) {
    const row = trace[d];
    const k = x - y;
    const prevK = k === -d || (k !== d && row[offset + k - 1] < row[offset + k + 1]) ? k + 1 : k - 1;
    const prevX = d === 0 ? 0 : row[offset + prevK];
    const prevY = d === 0 ? 0 : prevX - prevK;
    while (x > prevX && y > prevY) {
      x--;
      y--;
      script.push({ op: " ", line: a[x] });
    }
    if (d === 0) break;
    if (x === prevX) script.push({ op: "+", line: b[prevY] });
    else script.push({ op: "-", line: a[prevX] });
    x = prevX;
    y = prevY;
  }
  return script.reverse();
}

/**
 * How many lines a change added and removed.
 * @param {string | null} before  null when the file did not exist
 * @param {string | null} after  null when the file no longer exists
 * @returns {{ added: number, removed: number } | null}  null for binary content
 */
export function lineCounts(before, after) {
  if (isBinary(before) || isBinary(after)) return null;
  let added = 0;
  let removed = 0;
  for (const { op } of editScript(linesOf(before), linesOf(after))) {
    if (op === "+") added++;
    else if (op === "-") removed++;
  }
  return { added, removed };
}

/**
 * The unified diff of one file, with `--- a/<path>` and `+++ b/<path>` headers (`/dev/null` for a side that does
 * not exist) and hunks of CONTEXT_LINES lines of context, cut at MAX_DIFF_CHARS.
 * @param {string} path  relative to the environment
 * @param {string | null} before
 * @param {string | null} after
 * @returns {string | null}  null for binary content; "" when nothing changed
 */
export function unifiedDiff(path, before, after) {
  if (isBinary(before) || isBinary(after)) return null;
  const script = editScript(linesOf(before), linesOf(after));
  if (!script.some((entry) => entry.op !== " ")) return "";
  const out = [`--- ${before === null ? "/dev/null" : `a/${path}`}`, `+++ ${after === null ? "/dev/null" : `b/${path}`}`];
  // Old and new line numbers (one-based) at each entry of the script.
  const positions = [];
  let oldLine = 1;
  let newLine = 1;
  for (const entry of script) {
    positions.push({ oldLine, newLine });
    if (entry.op !== "+") oldLine++;
    if (entry.op !== "-") newLine++;
  }
  const changed = script.map((entry, index) => (entry.op !== " " ? index : -1)).filter((index) => index >= 0);
  let start = 0;
  while (start < changed.length) {
    let end = start;
    while (end + 1 < changed.length && changed[end + 1] - changed[end] <= 2 * CONTEXT_LINES) end++;
    const from = Math.max(0, changed[start] - CONTEXT_LINES);
    const to = Math.min(script.length - 1, changed[end] + CONTEXT_LINES);
    const lines = script.slice(from, to + 1);
    const oldCount = lines.filter((entry) => entry.op !== "+").length;
    const newCount = lines.filter((entry) => entry.op !== "-").length;
    const oldStart = oldCount ? positions[from].oldLine : positions[from].oldLine - 1;
    const newStart = newCount ? positions[from].newLine : positions[from].newLine - 1;
    out.push(`@@ -${oldStart},${oldCount} +${newStart},${newCount} @@`);
    for (const entry of lines) out.push(`${entry.op}${entry.line}`);
    start = end + 1;
  }
  const text = `${out.join("\n")}\n`;
  return text.length > MAX_DIFF_CHARS ? `${text.slice(0, MAX_DIFF_CHARS)}\n${DIFF_CUT_TEXT}\n` : text;
}
