// The attachments-in-context feature's rules: how a file or a long paste given with a message reads to the agent, and
// how an attachment too long for the context window is cut. Pure functions over strings.
//
// Ported from Unsloth Studio (AGPL-3.0, commit 2453070): the wrappers and the paste's name from
// studio/frontend/src/features/chat/utils/pasted-text.ts (`attachmentContentText`, `pastedTextFileName`); the path
// notes from the frontend's sandbox attachments, as studio/backend/core/inference/context_window.py reads them; the
// cut and its notices from context_window.py (`_cut_attachment_bodies`, `fit_oversized_attachments`: whole lines,
// the 12.5% margin, the 16-characters-a-token bound, the 64-character search step). The notes name the read tool and
// the agent's folder where Unsloth Studio names its python tool.

/** The deliveries of `attachmentDelivery`. */
export const DELIVERIES = ["inline", "pathNote", "inlineWithPathNote"];

/** The folder of the environment attachments are saved in. */
export const ATTACHMENTS_FOLDER = "attachments";

/** Room the cut leaves for what is added after it, so a cut message is not refused one step later. */
export const FIT_MARGIN = 0.125;

/** No tokenizer packs more characters than this into a token: a longer body cannot fit and is never counted. */
export const MAX_CHARS_PER_TOKEN = 16;

/** The binary search of a cut stops within this many characters. */
export const SEARCH_STEP_CHARS = 64;

const PASTED_NAME_MAX_CHARS = 32;
const PASTED_NAME_SCAN_CHARS = 256;
const PASTED_FALLBACK_NAME = "Pasted text";
const UNSAFE_NAME_CHARS = /[\\/:*?"<>|\p{Cc}]/gu;

/** A text block that is one attachment as the host sends it, or as this feature rendered or cut it to an excerpt. */
const RENDERED = /^(?<note>\[[^\n]*\]\n)?<(?<tag>attachment|pasted_text) name=(?<name>[^\n>]*?)(?<bytes> bytes=\d+)?>\n(?<body>[\s\S]*)\n<\/\k<tag>>(?<notice>\n\[[^\n]* is too long for the context window: only its first \d+ of (?<total>\d+) lines are above\.[^\n]*\])?$/;

/**
 * The parts of a text block holding one attachment, or null.
 * @param {string} text
 * @returns {{ note: string, tag: "attachment" | "pasted_text", name: string, bytes: string, body: string, total: number | null } | null}
 *   `total`: the lines of the whole file, when the block is already an excerpt
 */
export function parseAttachment(text) {
  const match = RENDERED.exec(String(text ?? ""));
  if (!match) return null;
  const { note = "", tag, name, bytes = "", body, total } = match.groups;
  return { note, tag, name, bytes, body, total: total ? Number(total) : null };
}

/**
 * The name a long paste is saved under: its first line, cleaned and cut at a word, with `.txt`.
 * @param {string} text
 * @returns {string}
 */
export function pastedTextFileName(text) {
  const line = String(text).split("\n").map((item) => item.slice(0, PASTED_NAME_SCAN_CHARS)).find((item) => item.trim()) ?? "";
  const cleaned = line.replace(UNSAFE_NAME_CHARS, " ").replace(/\s+/g, " ").trim();
  let snippet = cleaned.slice(0, PASTED_NAME_MAX_CHARS);
  if (cleaned.length > PASTED_NAME_MAX_CHARS) {
    const space = snippet.lastIndexOf(" ");
    if (space >= PASTED_NAME_MAX_CHARS / 2) snippet = snippet.slice(0, space);
  }
  snippet = snippet.replace(/[\s.]+$/, "");
  return `${snippet || PASTED_FALLBACK_NAME}.txt`;
}

/**
 * A name safe to save a file under in the attachments folder.
 * @param {string} name
 * @returns {string}
 */
export function safeFileName(name) {
  const cleaned = String(name).replace(UNSAFE_NAME_CHARS, " ").replace(/\s+/g, " ").replace(/^[.\s]+/, "").trim();
  return cleaned || PASTED_FALLBACK_NAME;
}

/**
 * The wrapper of an attachment's text (`pasted` for a long paste).
 * @param {{ name: string, text: string, pasted?: boolean }} input
 * @returns {string}
 */
export function wrapper({ name, text, pasted = false }) {
  if (!pasted) return `<attachment name=${name}>\n${text}\n</attachment>`;
  return `<pasted_text name=${name} bytes=${Buffer.byteLength(text)}>\n${text}\n</pasted_text>`;
}

/** The note before an attachment's text, naming where the whole file is. */
export const inlineNote = (name, path) => `[${name}: its text is below, so answer from it. The read tool has the file at path = ${JSON.stringify(path)}]`;

/** The note in place of an attachment's text. */
export const pathNote = (name, path) => `[${name} is saved at ${path} in your folder; open it with the read tool, where path = ${JSON.stringify(path)}]`;

/**
 * How one attachment reads to the agent under a delivery.
 * @param {{ name: string, path: string, text: string, pasted?: boolean }} input
 * @param {"inline" | "pathNote" | "inlineWithPathNote"} delivery
 * @returns {string}
 */
export function render(input, delivery) {
  if (delivery === "pathNote") return pathNote(input.name, input.path);
  const wrapped = wrapper(input);
  return delivery === "inlineWithPathNote" ? `${inlineNote(input.name, input.path)}\n${wrapped}` : wrapped;
}

/** Where the whole file is, as a cut notice says it. */
const whereText = (path) => `The whole file is at path = ${JSON.stringify(path)} in your folder, so read the part you need with the read tool`;

/** The lines of an attachment's body. */
const lineCount = (body) => (body.match(/\n/g)?.length ?? 0) + (body.endsWith("\n") ? 0 : 1);

/**
 * An attachment cut to its first whole lines within `keepChars` (`excerpt`), or to a note naming its path, with the
 * notice that says so; the attachment unchanged when its body is not longer than `keepChars`, or when it is an
 * excerpt already and `excerpt` asks for one (a cut is never cut again, so a request repeats it).
 * @param {string} text  a text block holding one attachment
 * @param {{ keepChars: number, excerpt: boolean, path: string }} input
 * @returns {string}
 */
export function cutAttachment(text, { keepChars, excerpt, path }) {
  const parts = parseAttachment(text);
  if (!parts || parts.body.length <= keepChars || (parts.total !== null && excerpt)) return text;
  const total = parts.total ?? lineCount(parts.body);
  let kept = excerpt ? parts.body.slice(0, keepChars) : "";
  kept = kept.includes("\n") ? kept.slice(0, kept.lastIndexOf("\n") + 1) : "";
  if (kept) {
    const lines = kept.match(/\n/g).length;
    const open = `<${parts.tag} name=${parts.name}${parts.bytes}>\n`;
    return `${parts.note}${open}${kept.slice(0, -1)}\n</${parts.tag}>\n[${parts.name} is too long for the context window: only its first ${lines} of ${total} lines are above. ${whereText(path)} instead of answering from this excerpt.]`;
  }
  return `[${parts.name} (${total} lines) is too long for the context window to show. ${whereText(path)}.]`;
}

/**
 * The largest number of characters of a body to keep so that `fits` holds, found by halving within
 * SEARCH_STEP_CHARS; 0 when even nothing does not fit.
 * @param {number} longest  the body's length
 * @param {number} target  the tokens the message may take
 * @param {(keepChars: number) => boolean} fits
 * @returns {number}
 */
export function keepChars(longest, target, fits) {
  let low = 0;
  let high = fits(0) ? Math.min(longest, target * MAX_CHARS_PER_TOKEN) : 0;
  while (high - low > SEARCH_STEP_CHARS) {
    const middle = Math.floor((low + high) / 2);
    if (fits(middle)) low = middle;
    else high = middle;
  }
  return low;
}
