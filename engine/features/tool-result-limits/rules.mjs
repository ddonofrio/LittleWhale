// The tool-result-limits rules: how much of one tool result the model reads, which part is kept, and the notice
// that says where the whole result is and how to read the rest with the tools the agent has. Plain functions of
// a text, the agent's limits, and what is known about its context window; they write no file. plugin.mjs saves
// the whole result and applies the cut in `tools/post-execute`.
//
// Ported from Unsloth Studio (AGPL-3.0), commit 2453070ae4802f4e14ecffd10e593c613a1f70f8,
// studio/backend/core/inference/tools.py: `_truncate`, `_head_whole_lines`, `_zero_room_stub`, `_spill_phrase`,
// `_capitalise`, `_result_char_budget`, MAX_TOOL_TEXT_CHARS, _SPILL_MAX_BYTES, _PAGE_CONTEXT_SHARE's formula,
// _UNMEASURED_ROOM_MARGIN, _MIN_PAGE_CHARS. From Kilo Code (MIT), commit 7c44bcc13dec1b7e04470da33e66284eaa30c6f9,
// packages/opencode/src/tool/truncate.ts: the line and byte cut, the "...N lines truncated..." notice and its two
// hints. From DeepSeek Harness (MIT): the `[...]` gap and the spill notice of packages/spill/spill-policy
// (src/index.ts, src/notice.ts), the retrieval hint of packages/spill/spill-local/src/index.ts, and the token
// density of packages/llm/token-meter/src/estimate.ts.

/** Every result, in every preset, is cut to this many characters (Unsloth's MAX_TOOL_TEXT_CHARS, tools.py). */
export const HARD_CAP_CHARS = 256_000;

/** A saved result is at most this many bytes; past it only its start is saved (Unsloth's _SPILL_MAX_BYTES). */
export const SPILL_MAX_BYTES = 8 * 1024 * 1024;

/** Characters per token, the density DeepSeek Harness's meter and Unsloth's window share both assume. */
export const CHARS_PER_TOKEN = 4;

/** An estimated room is halved, since the estimate may undercount (Unsloth's _UNMEASURED_ROOM_MARGIN). */
export const UNMEASURED_ROOM_MARGIN = 0.5;

/** The window share never lowers a result below this many characters (Unsloth's _MIN_PAGE_CHARS). */
export const MIN_SHARE_CHARS = 2000;

/** Tools whose results are kept at their end under `toolDefault` (Kilo Code's shell keeps the tail). */
export const SHELL_TOOLS = ["bash", "pwsh"];

/** Tools that bound their own output and are left to the hard cap and the room (DeepSeek Harness and Kilo Code). */
export const EXEMPT_TOOLS = ["read"];

/** The most lines one `read` call returns (DeepSeek Harness's READ_LIMIT, tool-fs/src/read.ts). */
export const READ_MAX_LINES = 2000;

/** Put between the head and the tail of a result cut at both ends (DeepSeek Harness's spill-policy GAP). */
export const GAP = "\n\n[...]\n\n";

/** The values of `toolResultSizeUnit`. */
export const UNITS = ["tokens", "chars", "bytes"];

/** The values of `truncationKeeps`. */
export const KEEPS = ["head", "tail", "headAndTail", "toolDefault"];

/** The values of `continuationHint`. */
export const HINTS = ["readTool", "delegate", "exactCommand"];

/** The status lines DeepSeek Harness's bash puts last (tool-bash/src/render.ts); a cut always keeps them. */
const STATUS_TAIL = /(?:\n\[(?:exit code: -?\d+|killed by signal: [^\]\n]+|timed out after \d+ms|stopped: [^\]\n]*)\])+$/;

/**
 * DeepSeek Harness's retrieval hint (spill-local), sent after the notice of a cut under `readTool` to an agent that
 * has `read`.
 */
export const READ_TOOL_HINT = "Use read with offset/limit, or grep this path to search within it.";

/** Kilo Code's hint for an agent that can delegate (truncate.ts), with this engine's tool names. Sent under `delegate`. */
export const DELEGATE_HINT =
  "Use the subagent tool to have an agent process this file with grep and read (with offset/limit). Do NOT read the full file yourself - delegate to save context.";

/** Kilo Code's hint for an agent that cannot delegate (truncate.ts), with this engine's tool names. Sent under `delegate`. */
export const KILO_READ_HINT = "Use grep to search the full content or read with offset/limit to view specific sections.";

/** Sent in place of a hint to an agent that has neither `read` nor a shell: it is told it cannot open the file. */
export const NO_READER_HINT = "This agent has no tool that reads files, so it cannot open it.";

/**
 * Sent in place of DeepSeek Harness's or Kilo Code's hint to an agent that has a shell but no `read`.
 * @param {string} command  the exact command that prints the next part
 * @returns {string}
 */
export function shellHint(command) {
  return `Read it in parts with bash, e.g. ${command}`;
}

/**
 * Unsloth's spill phrase (`_spill_phrase`): where the whole result is, or its first part when it was too large.
 * @param {string} path
 * @param {boolean} complete
 * @returns {string}
 */
export function spillPhrase(path, complete) {
  return complete ? `full output saved to ${path}` : `the first ${SPILL_MAX_BYTES} bytes of it are saved to ${path}`;
}

/**
 * Unsloth's zero-room stub (`_zero_room_stub`): the whole result when the window has no room for any of it.
 * @param {number} size  the result's length in characters
 * @param {{ path: string, complete: boolean } | null} spill
 * @returns {string}
 */
export function zeroRoomStub(size, spill) {
  return `(output omitted: ${size} chars, no context room left${spill ? `, ${spillPhrase(spill.path, spill.complete)}` : ""})`;
}

/**
 * The agent's limits, as the options give them.
 * @typedef {object} Limits
 * @property {number | null} maxSize  `toolResultMaxSize`, in `unit`; null for no limit
 * @property {"tokens" | "chars" | "bytes"} unit
 * @property {number | null} maxLines
 * @property {number} windowPercent  1 to 100
 * @property {boolean} fitToRoom
 * @property {"head" | "tail" | "headAndTail" | "toolDefault"} keeps
 * @property {"readTool" | "delegate" | "exactCommand"} hint
 */

/**
 * The tools an agent has that matter to the hint.
 * @typedef {{ read: boolean, bash: boolean, subagent: boolean }} Readers
 */

/** The byte length of a text in UTF-8. */
export const bytesOf = (text) => Buffer.byteLength(text, "utf8");

/** The number of lines of a text, as Unsloth and Kilo Code count them: one more than its line breaks. */
export const linesOf = (text) => text.split("\n").length;

/** The number of lines a kept part shows: a trailing line break ends a line, it does not start one. */
const shownLines = (text) => (text ? linesOf(text) - (text.endsWith("\n") ? 1 : 0) : 0);

/**
 * What bounds one result: the whole result's characters and bytes, the body's lines, and the room.
 * @param {Limits} limits
 * @param {{ tool: string, window: number | null, room: { tokens: number, measured: boolean } | null }} input
 * @returns {{ chars: number, bytes: number | null, lines: number | null, roomChars: number | null }}
 */
export function budgetsOf(limits, { tool, window, room }) {
  let chars = HARD_CAP_CHARS;
  let bytes = null;
  let lines = null;
  if (!EXEMPT_TOOLS.includes(tool)) {
    if (limits.maxSize !== null && limits.unit === "chars") chars = Math.min(chars, limits.maxSize);
    if (limits.maxSize !== null && limits.unit === "tokens") chars = Math.min(chars, limits.maxSize * CHARS_PER_TOKEN);
    if (limits.maxSize !== null && limits.unit === "bytes") bytes = limits.maxSize;
    if (window && limits.windowPercent < 100) {
      chars = Math.min(chars, Math.max(MIN_SHARE_CHARS, Math.floor((window * CHARS_PER_TOKEN * limits.windowPercent) / 100)));
    }
    lines = limits.maxLines;
  }
  let roomChars = null;
  if (limits.fitToRoom && room) {
    const tokens = room.measured ? room.tokens : Math.floor(room.tokens * UNMEASURED_ROOM_MARGIN);
    roomChars = Math.max(0, tokens) * CHARS_PER_TOKEN;
  }
  return { chars, bytes, lines, roomChars };
}

/**
 * Which end a result keeps.
 * @param {Limits["keeps"]} keeps
 * @param {string} tool
 * @returns {"head" | "tail" | "headAndTail"}
 */
export function directionOf(keeps, tool) {
  if (keeps === "toolDefault") return SHELL_TOOLS.includes(tool) ? "tail" : "head";
  return keeps;
}

/** A character count that does not split a surrogate pair. */
function safeEnd(text, n) {
  const code = text.charCodeAt(n - 1);
  return n > 0 && n < text.length && code >= 0xd800 && code <= 0xdbff ? n - 1 : n;
}

/** The longest prefix length, at most `n`, whose UTF-8 is at most `max` bytes. */
function bytePrefix(text, n, max) {
  if (bytesOf(text.slice(0, n)) <= max) return n;
  let lo = 0;
  let hi = n;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (bytesOf(text.slice(0, mid)) <= max) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/**
 * The start of the part of a text kept from its head, within the budgets: cut on a line break when one lies in the
 * kept half (Unsloth's `_head_whole_lines`).
 * @param {string} text
 * @param {{ chars: number, bytes: number | null, lines: number | null }} budget
 * @returns {{ text: string, boundary: boolean, byLines: boolean }}
 */
export function keepHead(text, { chars, bytes, lines }) {
  let n = Math.max(0, Math.min(text.length, chars));
  let byLines = false;
  if (lines !== null) {
    let index = -1;
    for (let found = 0; found < lines; found += 1) {
      index = text.indexOf("\n", index + 1);
      if (index < 0) break;
    }
    if (index >= 0 && index < n) {
      n = index;
      byLines = true;
    }
  }
  if (bytes !== null) {
    const fitted = bytePrefix(text, n, Math.max(0, bytes));
    if (fitted < n) byLines = false;
    n = fitted;
  }
  n = safeEnd(text, n);
  if (n >= text.length) return { text, boundary: true, byLines: false };
  let head = text.slice(0, n);
  if (text[n] === "\n" || head.endsWith("\n")) return { text: head, boundary: true, byLines };
  const cut = head.lastIndexOf("\n");
  if (cut > 0 && cut >= n / 2) return { text: head.slice(0, cut), boundary: true, byLines };
  return { text: head, boundary: false, byLines };
}

/**
 * The part of a text kept from its end, within the budgets: from a line start when one lies in the kept half.
 * @param {string} text
 * @param {{ chars: number, bytes: number | null, lines: number | null }} budget
 * @returns {{ text: string, boundary: boolean, byLines: boolean }}
 */
export function keepTail(text, { chars, bytes, lines }) {
  let start = Math.max(0, text.length - Math.max(0, chars));
  let byLines = false;
  if (lines !== null) {
    let index = text.length;
    let found = 0;
    for (; found < lines; found += 1) {
      index = text.lastIndexOf("\n", index - 1);
      if (index < 0) break;
    }
    if (lines === 0) index = text.length - 1;
    if (index >= 0 && index + 1 > start) {
      start = index + 1;
      byLines = true;
    }
  }
  if (bytes !== null) {
    const max = Math.max(0, bytes);
    if (bytesOf(text.slice(start)) > max) {
      byLines = false;
      let lo = start;
      let hi = text.length;
      while (lo < hi) {
        const mid = Math.floor((lo + hi) / 2);
        if (bytesOf(text.slice(mid)) <= max) hi = mid;
        else lo = mid + 1;
      }
      start = lo;
    }
  }
  const code = text.charCodeAt(start);
  if (start > 0 && code >= 0xdc00 && code <= 0xdfff) start += 1;
  if (start <= 0) return { text, boundary: true, byLines: false };
  const tail = text.slice(start);
  if (text[start - 1] === "\n") return { text: tail, boundary: true, byLines };
  const next = tail.indexOf("\n");
  if (next >= 0 && next < tail.length / 2) return { text: tail.slice(next + 1), boundary: true, byLines };
  return { text: tail, boundary: false, byLines };
}

/**
 * Cut a text to the budgets, keeping its head, its tail, or both halves.
 * @param {string} text
 * @param {"head" | "tail" | "headAndTail"} direction
 * @param {{ chars: number, bytes: number | null, lines: number | null }} budget  for the kept text, gap included
 * @returns {{ head: string, tail: string, boundary: boolean, byLines: boolean }}
 */
export function cut(text, direction, budget) {
  if (direction === "head") {
    const head = keepHead(text, budget);
    return { head: head.text, tail: "", boundary: head.boundary, byLines: head.byLines };
  }
  if (direction === "tail") {
    const tail = keepTail(text, budget);
    return { head: "", tail: tail.text, boundary: tail.boundary, byLines: tail.byLines };
  }
  const half = (value, up) => (value === null ? null : up ? Math.ceil(value / 2) : Math.floor(value / 2));
  const chars = Math.max(0, budget.chars - GAP.length);
  const bytes = budget.bytes === null ? null : Math.max(0, budget.bytes - bytesOf(GAP));
  const head = keepHead(text, { chars: half(chars, true), bytes: half(bytes, true), lines: half(budget.lines, true) });
  const rest = text.slice(head.text.length);
  const tail = keepTail(rest, { chars: half(chars, false), bytes: half(bytes, false), lines: half(budget.lines, false) });
  return { head: head.text, tail: tail.text, boundary: head.boundary && tail.boundary, byLines: head.byLines || tail.byLines };
}

/**
 * The exact call or command that shows the next part of a saved result, for the tools the agent has; null when it
 * has no tool that reads files. With `read` it is a `read` call; with a shell only, `sed -n` on whole lines and
 * `tail -c | head -c` after a cut inside a line (Unsloth's resume commands).
 * @param {object} input
 * @param {string} input.path
 * @param {Readers} input.readers
 * @param {number} input.from  the first omitted line, 1-based
 * @param {number} input.to  the last omitted line
 * @param {number} input.page  how many lines to ask for
 * @param {{ offset: number, span: number } | null} input.bytes  where the omitted part starts in bytes and its size, after a cut inside a line
 * @returns {string | null}
 */
export function resumeCommand({ path, readers, from, to, page, bytes }) {
  const count = Math.max(1, Math.min(page, to - from + 1));
  if (bytes && readers.bash) return `tail -c +${bytes.offset + 1} ${path} | head -c ${Math.max(1, bytes.span)}`;
  if (readers.read) return `read ${JSON.stringify({ file_path: path, offset: from, limit: Math.min(count, READ_MAX_LINES) })}`;
  if (readers.bash) return `sed -n '${from},${from + count - 1}p' ${path}`;
  return null;
}

/**
 * The facts of one cut, from which a notice is written.
 * @typedef {object} CutFacts
 * @property {string} tool
 * @property {number} size  the result's characters
 * @property {number} totalBytes
 * @property {number} totalLines
 * @property {string} head
 * @property {string} tail
 * @property {boolean} boundary  whether both kept parts end and start on line breaks
 * @property {boolean} byLines  whether the line limit decided the cut
 * @property {string} status  the status lines kept after the cut, with their leading line break
 * @property {{ path: string, complete: boolean } | null} spill
 * @property {Readers} readers
 */

/**
 * The omitted part as lines and bytes, and the words for what is shown, in Unsloth's terms.
 * @param {CutFacts} facts
 */
function shownOf(facts) {
  const { head, tail, size, totalLines } = facts;
  const headLines = shownLines(head);
  const tailLines = tail ? linesOf(tail) : 0;
  const from = headLines + 1;
  const to = Math.max(from, totalLines - tailLines);
  let where;
  if (facts.boundary) {
    if (head && tail) where = `showing lines 1-${headLines} and ${to + 1}-${totalLines} of ${totalLines}`;
    else if (tail) where = `showing lines ${to + 1}-${totalLines} of ${totalLines}`;
    else where = `showing lines 1-${headLines} of ${totalLines}`;
  } else if (head && tail) where = `showing the first ${head.length} and the last ${tail.length} chars of ${size}`;
  else if (tail) where = `showing the last ${tail.length} chars of ${size}`;
  else where = `showing the first ${head.length} chars of ${size}`;
  const headBytes = bytesOf(head);
  const bytes = facts.boundary ? null : { offset: headBytes, span: Math.max(1, facts.totalBytes - headBytes - bytesOf(tail)) };
  return { from, to, page: Math.max(1, headLines || tailLines), where, bytes };
}

/**
 * The notice after a cut result: how much was left out, where the whole result is, and how to read the rest, in the
 * words of the project the `continuationHint` comes from. It starts with the blank line that separates it.
 * @param {Limits["hint"]} hint
 * @param {CutFacts} facts
 * @returns {string}
 */
export function noticeOf(hint, facts) {
  const kept = facts.head.length + facts.tail.length;
  const omittedBytes = Math.max(0, facts.totalBytes - bytesOf(facts.head) - bytesOf(facts.tail) - bytesOf(facts.status));
  const shown = shownOf(facts);
  const command = facts.spill ? resumeCommand({ path: facts.spill.path, readers: facts.readers, ...shown }) : null;
  const fallback = command ? shellHint(command) : NO_READER_HINT;
  if (hint === "readTool") {
    // DeepSeek Harness's spill notice (spill-policy/src/notice.ts) with spill-local's retrieval hint.
    if (!facts.spill) return `\n\n(Omitted ${omittedBytes} bytes. The full formatted result could not be saved.)`;
    return `\n\n(Omitted ${omittedBytes} bytes. Full formatted result stored at: ${facts.spill.path}. ${facts.readers.read ? READ_TOOL_HINT : fallback})`;
  }
  if (hint === "delegate") {
    // Kilo Code's notice (truncate.ts): the unit the cut was decided by, then the hint by whether the agent can delegate.
    const statusLines = facts.status ? linesOf(facts.status) - 1 : 0;
    const removed = facts.byLines ? facts.totalLines - shownLines(facts.head) - (facts.tail ? linesOf(facts.tail) : 0) - statusLines : omittedBytes;
    const unit = facts.byLines ? "lines" : "bytes";
    if (!facts.spill) return `\n\n...${removed} ${unit} truncated...\n\nThe tool call succeeded but the output was truncated. The full output could not be saved.`;
    const advice = facts.readers.subagent ? DELEGATE_HINT : facts.readers.read ? KILO_READ_HINT : fallback;
    return `\n\n...${removed} ${unit} truncated...\n\nThe tool call succeeded but the output was truncated. Full output saved to: ${facts.spill.path}\n${advice}`;
  }
  // Unsloth's notice (`_truncate`), with the next page as an exact call.
  const common = `\n\n... (truncated to ${kept} chars for the model; ${shown.where}, ${facts.size} chars total.`;
  if (!facts.spill) return `${common} The full output is not retained here.)`;
  const phrase = spillPhrase(facts.spill.path, facts.spill.complete);
  const located = `${common} ${phrase[0].toUpperCase()}${phrase.slice(1)}`;
  return command ? `${located} -- continue with:\n  ${command})` : `${located}.)`;
}

/**
 * What the model reads of one tool result, or null when the result is under every limit and stays as it is.
 * `content` is the kept text (with the gap and the status lines); `notice` goes where notices go, or is null for the
 * zero-room stub, which is the whole content and comes with the no-room note (`starved`).
 * @param {object} input
 * @param {string} input.text  the tool's result
 * @param {string} input.tool
 * @param {Limits} input.limits
 * @param {number | null} input.window  the model's context window in tokens, or null when unknown
 * @param {{ tokens: number, measured: boolean } | null} input.room  the room left in the window, or null when unknown
 * @param {Readers} input.readers
 * @param {{ path: string, complete: boolean } | null} input.spill  where the whole result is saved, or null when it could not be
 * @returns {{ content: string, notice: string | null, starved: boolean } | null}
 */
export function limitResult({ text, tool, limits, window, room, readers, spill }) {
  const budget = budgetsOf(limits, { tool, window, room });
  const totalBytes = bytesOf(text);
  const totalLines = linesOf(text);
  const fits =
    text.length <= budget.chars &&
    (budget.bytes === null || totalBytes <= budget.bytes) &&
    (budget.lines === null || totalLines <= budget.lines) &&
    (budget.roomChars === null || text.length <= budget.roomChars);
  if (fits) return null;

  const status = STATUS_TAIL.exec(text)?.[0] ?? "";
  const body = text.slice(0, text.length - status.length);
  const direction = directionOf(limits.keeps, tool);
  const facts = (part) => ({ tool, size: text.length, totalBytes, totalLines, ...part, status, spill, readers });
  // The longest the notice can be: nothing kept, so every count is at its largest.
  const worst = noticeOf(limits.hint, facts({ head: "", tail: "", boundary: false, byLines: true }));
  const slack = 32;

  if (budget.roomChars !== null && budget.roomChars - worst.length - status.length - slack <= 0) {
    const stub = `${status ? `${status.slice(1)}\n` : ""}${zeroRoomStub(text.length, spill)}`;
    // A short result costs less than any notice about it (Unsloth).
    if (stub.length >= text.length) return null;
    return { content: stub, notice: null, starved: true };
  }

  const total = Math.min(budget.chars, budget.roomChars ?? Infinity);
  let reserve = worst.length + status.length + slack;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const kept = cut(body, direction, {
      chars: Math.max(0, total - reserve),
      bytes: budget.bytes === null ? null : Math.max(0, budget.bytes - bytesOf(worst) - bytesOf(status) - slack),
      lines: budget.lines === null ? null : Math.max(0, budget.lines - (status ? linesOf(status) - 1 : 0)),
    });
    const parts = facts(kept);
    const notice = noticeOf(limits.hint, parts);
    const content = `${kept.head}${kept.head && kept.tail ? GAP : ""}${kept.tail}${status}`;
    const over = content.length + notice.length - total;
    if (over <= 0 || attempt === 3) return { content, notice, starved: false };
    reserve += over;
  }
  return null;
}

/**
 * The bash notices of DeepSeek Harness's tool-bash (render.ts) that name the file a stream was saved to.
 * The path is group 1 (one path) or group 2 (a list).
 */
export const SHELL_SPILL_NOTICE = /\[output truncated; full output: ([^\]\n]+)\]|\[some output was dropped from memory; full output: ([^\]\n]+)\]/g;

/**
 * The files a shell result names as its saved full output, absolute, in order, each once.
 * @param {string} text
 * @returns {string[]}
 */
export function shellSpillPaths(text) {
  const paths = [];
  for (const match of text.matchAll(SHELL_SPILL_NOTICE)) {
    const named = match[1] ? [match[1]] : match[2].split(", ");
    for (const path of named) if (path.startsWith("/") && !paths.includes(path)) paths.push(path);
  }
  return paths;
}

/**
 * A shell result with the paths of its saved streams replaced.
 * @param {string} text
 * @param {Record<string, string>} moved  old path → new path
 * @returns {string}
 */
export function replaceShellSpillPaths(text, moved) {
  return text.replace(SHELL_SPILL_NOTICE, (notice) => {
    let out = notice;
    for (const [from, to] of Object.entries(moved)) out = out.split(from).join(to);
    return out;
  });
}

/**
 * Where a cut result of one call is saved: a folder per agent under the engine's own folder in the environment, a
 * file named by the call. Relative to the environment, which is every tool's working directory.
 * @param {string} agentId
 * @param {string} callId
 * @param {string} [suffix]  told apart from an earlier file of the same name
 * @returns {string}
 */
export function spillPathOf(agentId, callId, suffix = "") {
  const safe = (value) => String(value).replace(/[^A-Za-z0-9._-]/g, "_").replace(/^\.+/, "_") || "_";
  return `${SPILL_FOLDER}/${safe(agentId)}/${safe(callId)}${suffix}.txt`;
}

/** The engine's folder for saved results, relative to the environment. */
export const SPILL_FOLDER = ".littlewhale/tool-output";
