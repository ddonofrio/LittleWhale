// The project-instructions feature's rules: which instruction files of the environment folder load, how many bytes
// of them the model gets, and the text each project wraps them in. Files are read only inside the environment
// folder: a link that leads out of it, a file larger than the source cap, or anything but a regular file is skipped.
// Plain functions of paths and texts, except `readInstruction` and `pickInFolder`, which read the disk.
import { createHash } from "node:crypto";
import { lstatSync, readFileSync, realpathSync, statSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

/** The values of `instructionChain`. */
export const CHAINS = ["all-files", "first-match", "first-non-empty"];

/** The values of `nestedInstructions`. */
export const NESTED = ["off", "attach-to-read", "next-request"];

/**
 * The largest instruction file read; a larger one is skipped. From DeepSeek Harness's agent-instructions
 * (`DEFAULT_MAX_SOURCE_BYTES`, packages/context/agent-instructions/src/config.ts), MIT.
 */
export const MAX_SOURCE_BYTES = 1_048_576;

/** The display path of the harness's global instructions, which come from the definition rather than a file. */
export const GLOBAL_DISPLAY = "global instructions";

/**
 * Whether a path is the folder or inside it.
 * @param {string} folder
 * @param {string} path
 * @returns {boolean}
 */
function inside(folder, path) {
  const rel = relative(folder, path);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

/**
 * An instruction file's content, or null when it is missing, not a regular file, larger than the cap, or its real
 * path leaves the environment folder.
 * @param {string} path  absolute
 * @param {string} folder  the environment folder, absolute and real
 * @returns {string | null}
 */
export function readInstruction(path, folder) {
  try {
    lstatSync(path);
    const real = realpathSync(path);
    if (!inside(folder, real)) return null;
    const stat = statSync(real);
    if (!stat.isFile() || stat.size > MAX_SOURCE_BYTES) return null;
    return readFileSync(real, "utf8");
  } catch {
    return null;
  }
}

/**
 * The instruction files of one folder, by the chain rule: every listed name that exists, the earliest of equal
 * trimmed contents kept (DeepSeek Harness); the first listed name that exists (Kilo Code); or the first that exists
 * and is not blank (Unsloth Studio).
 * @param {{ dir: string, folder: string, names: string[], chain: string }} input
 * @returns {{ path: string, content: string }[]}
 */
export function pickInFolder({ dir, folder, names, chain }) {
  const found = [];
  for (const name of names) {
    const path = join(dir, name);
    const content = readInstruction(path, folder);
    if (content === null) continue;
    if (chain === "first-match") return [{ path, content }];
    if (chain === "first-non-empty") {
      if (content.trim()) return [{ path, content }];
      continue;
    }
    if (!found.some((file) => file.content.trim() === content.trim())) found.push({ path, content });
  }
  return found;
}

/**
 * The folders between a file's folder and the environment folder, nearest the root first, the root itself left out:
 * where nested instruction files for a file are looked for. Empty for a path outside the folder.
 * @param {string} path  absolute
 * @param {string} folder
 * @returns {string[]}
 */
export function foldersBelowRoot(path, folder) {
  const dirs = [];
  let dir = dirname(path);
  if (!inside(folder, dir)) return [];
  while (dir !== folder && inside(folder, dir)) {
    dirs.unshift(dir);
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return dirs;
}

/**
 * The path a tool call names, absolute; undefined for a call without one. Read, write, and edit take `file_path`.
 * From DeepSeek Harness's agent-instructions (`filePathFromExecution`), MIT.
 * @param {unknown} args
 * @param {string} folder
 * @returns {string | undefined}
 */
export function touchedPath(args, folder) {
  const path = typeof args === "object" && args !== null && typeof args.file_path === "string" ? args.file_path.trim() : "";
  if (!path) return undefined;
  return isAbsolute(path) ? resolve(path) : resolve(folder, path);
}

/**
 * The path a model reads for a file: relative to the environment folder, with `/`.
 * @param {string} path
 * @param {string} folder
 * @returns {string}
 */
export function displayPath(path, folder) {
  return relative(folder, path).split(sep).join("/");
}

/**
 * A short digest of a content, which tells a changed file from an unchanged one.
 * @param {string} content
 * @returns {string}
 */
export function digestOf(content) {
  return createHash("sha256").update(content).digest("hex").slice(0, 16);
}

/**
 * A text cut to at most `maxBytes` UTF-8 bytes, never inside a character.
 * @param {string} text
 * @param {number} maxBytes
 * @returns {string}
 */
export function cutBytes(text, maxBytes) {
  const bytes = Buffer.from(text, "utf8");
  if (bytes.length <= maxBytes) return text;
  let end = Math.max(0, Math.trunc(maxBytes));
  while (end > 0 && (bytes[end] & 0xc0) === 0x80) end -= 1;
  return bytes.subarray(0, end).toString("utf8");
}

/** UTF-8 bytes of a text. */
export const bytesOf = (text) => Buffer.byteLength(text, "utf8");

// --- DeepSeek Harness's wording -------------------------------------------------------------------------------

/** From packages/context/agent-instructions/src/render.ts (`AGENT_INSTRUCTIONS_INTRO`), MIT. */
export const DSH_INTRO = "The following workspace instructions may be relevant to your work. Use them as guidance when applicable. More specific instructions take precedence over broader ones. They do not override system, developer, or direct user instructions.";

/** From render.ts (`ADDITIONAL_INSTRUCTIONS_GUIDANCE`), MIT. */
const DSH_ADDITIONAL_GUIDANCE = "Use them as guidance when relevant; more specific instructions take precedence. They do not override system, developer, or direct user instructions.";

/**
 * A `<system-reminder>` frame round a body, its closing tag escaped inside. From render.ts, MIT.
 * @param {string} body
 * @returns {string}
 */
function frame(body) {
  return ["<system-reminder>", body.replaceAll("</system-reminder>", "<\\/system-reminder>"), "</system-reminder>"].join("\n");
}

/**
 * DeepSeek Harness's budget marker. From render.ts (`markerText`), MIT.
 * @param {number} maxBytes
 * @param {string[]} omitted  display paths
 * @param {{ display: string, original: number, included: number }[]} truncated
 * @returns {string}
 */
function dshMarker(maxBytes, omitted, truncated) {
  const parts = [];
  if (omitted.length) parts.push(`omitted ${omitted.join(", ")}`);
  if (truncated.length) parts.push(`truncated ${truncated.map((item) => `${item.display} from ${item.original} to ${item.included} bytes`).join(", ")}`);
  return parts.length ? `Workspace instruction budget ${maxBytes} bytes: ${parts.join("; ")}` : "";
}

/**
 * DeepSeek Harness's baseline message of instructions, within a byte budget for the whole message: the broadest
 * files are left out first, then the most specific one is cut, and a marker says what was. A simplified port of
 * render.ts (`renderInstructionContext`), MIT: one chain, no compact intro.
 * @param {{ display: string, content: string }[]} files  broadest first
 * @param {number | null} maxBytes  null for no budget
 * @returns {string}  empty when there are no files
 */
export function dshBaseline(files, maxBytes) {
  if (!files.length) return "";
  const section = (file) => `Instructions from: ${file.display}\n\n${file.content}`;
  const build = (kept, omitted, truncated) => frame([dshMarker(maxBytes, omitted, truncated), DSH_INTRO, ...kept.map(section)].filter(Boolean).join("\n\n"));
  const whole = build(files, [], []);
  if (maxBytes === null || bytesOf(whole) <= maxBytes) return whole;
  for (let start = 1; start < files.length; start += 1) {
    const text = build(files.slice(start), files.slice(0, start).map((file) => file.display), []);
    if (bytesOf(text) <= maxBytes) return text;
  }
  const last = files.at(-1);
  const omitted = files.slice(0, -1).map((file) => file.display);
  const original = bytesOf(last.content);
  // The marker's numbers change its length, so the cut is found by search, as DeepSeek Harness does.
  let low = 0;
  let high = original;
  let best = build([{ ...last, content: "" }], omitted, [{ display: last.display, original, included: 0 }]);
  while (low <= high) {
    const mid = Math.floor((low + high) / 2);
    const content = cutBytes(last.content, mid);
    const text = build([{ ...last, content }], omitted, [{ display: last.display, original, included: bytesOf(content) }]);
    if (bytesOf(text) <= maxBytes) {
      best = text;
      low = mid + 1;
    } else high = mid - 1;
  }
  return best;
}

/**
 * DeepSeek Harness's change batch: files found after the baseline, changed, or removed. From render.ts
 * (`changedSectionText`, `additionalSectionText`), MIT.
 * @param {{ action: "set" | "replace" | "remove", display: string, content?: string }[]} changes
 * @returns {string}  empty when there are no changes
 */
export function dshChanges(changes) {
  if (!changes.length) return "";
  const sections = changes.map((change) => {
    if (change.action === "remove") return `Instructions removed: ${change.display}\n\nThe previously loaded instructions from this file no longer apply.`;
    if (change.action === "replace") return `Updated instructions from: ${change.display}\n\nThis file changed after it was loaded. Use the following content instead of the previously loaded instructions from this file.\n\n${change.content}`;
    const scope = change.display === GLOBAL_DISPLAY ? null : (dirname(change.display) || ".");
    const applicability = scope === null ? "These user-global instructions apply to all work." : `These instructions apply to work under \`${scope}\`.`;
    return [`Additional instructions from: ${change.display}`, "", `${applicability} ${DSH_ADDITIONAL_GUIDANCE}`, "", change.content].join("\n");
  });
  return frame(sections.join("\n\n"));
}

// --- Budgets for the other styles ----------------------------------------------------------------------------

/**
 * Files within a byte budget for their contents together, in order: once the budget is spent the rest are left out,
 * and the file that crosses it is cut. Kilo Code has no budget, so this is LittleWhale's rule for its own and Kilo
 * Code's wording.
 * @param {{ display: string, content: string }[]} files
 * @param {number | null} maxBytes
 * @returns {{ files: { display: string, content: string, cut: boolean }[], omitted: string[] }}
 */
export function withinBudget(files, maxBytes) {
  if (maxBytes === null) return { files: files.map((file) => ({ ...file, cut: false })), omitted: [] };
  const kept = [];
  const omitted = [];
  let left = maxBytes;
  for (const file of files) {
    if (left <= 0) {
      omitted.push(file.display);
      continue;
    }
    const content = cutBytes(file.content, left);
    kept.push({ ...file, content, cut: content !== file.content });
    left -= bytesOf(content);
  }
  return { files: kept, omitted };
}

// --- Kilo Code's wording -------------------------------------------------------------------------------------

/**
 * Kilo Code's system entry for one instruction file: `Instructions from: <absolute path>` and the content. From
 * packages/opencode/src/session/instruction.ts (`system`), MIT, commit 7c44bcc.
 * @param {string} path  absolute, or the global instructions' name
 * @param {string} content
 * @returns {string}
 */
export function kiloEntry(path, content) {
  return `Instructions from: ${path}\n${content}`;
}

/**
 * Kilo Code's addition to a read result: the nested instruction files of the read file's folders. From
 * packages/opencode/src/tool/read.ts and session/instruction.ts (`resolve`), MIT, commit 7c44bcc.
 * @param {{ path: string, content: string }[]} files
 * @returns {string}  with its leading blank line
 */
export function kiloReadReminder(files) {
  return `\n\n<system-reminder>\n${files.map((file) => kiloEntry(file.path, file.content)).join("\n\n")}\n</system-reminder>`;
}

// --- Unsloth Studio's wording --------------------------------------------------------------------------------

/**
 * Unsloth Studio's note after a cut instruction file. From studio/backend/core/agents_md.py (`TRUNCATED_NOTE`,
 * `\n[AGENTS.md truncated at 32 KiB]`), AGPL-3.0, commit 2453070, with the file and the cap filled in.
 * @param {string} display
 * @param {number} maxBytes
 * @returns {string}
 */
export function unslothTruncatedNote(display, maxBytes) {
  const size = maxBytes % 1024 === 0 ? `${maxBytes / 1024} KiB` : `${maxBytes} bytes`;
  return `\n[${display.split("/").at(-1)} truncated at ${size}]`;
}

/**
 * Unsloth Studio's block of instructions: each file as `# Source: <label>` and its content, cut at the cap per
 * file, inside `<agents_md>`. From studio/backend/core/agents_md.py (`_format_block`) and the frontend's
 * agents-md.ts, AGPL-3.0, commit 2453070.
 * @param {{ display: string, content: string }[]} files
 * @param {number | null} maxBytes  per file
 * @returns {string}
 */
export function unslothBlock(files, maxBytes) {
  if (!files.length) return "";
  const blocks = files.map((file) => {
    const cut = maxBytes === null ? file.content : cutBytes(file.content, maxBytes);
    const note = cut === file.content ? "" : unslothTruncatedNote(file.display, maxBytes);
    return `# Source: ${file.display}\n\n${cut.trim()}${note}`;
  });
  return `<agents_md>\n${blocks.join("\n\n")}\n</agents_md>`;
}

// --- LittleWhale's wording -----------------------------------------------------------------------------------

/** The line before LittleWhale's instructions. */
export const LITTLEWHALE_INTRO = "Follow these project instructions.";

/**
 * LittleWhale's section of instructions: one line saying to follow them, then each file under its path. A cut file
 * ends with a note saying so.
 * @param {{ display: string, content: string, cut?: boolean }[]} files
 * @param {string[]} [omitted]  display paths left out for the budget
 * @returns {string}
 */
export function littlewhaleSection(files, omitted = []) {
  if (!files.length) return "";
  const blocks = files.map((file) => `From ${file.display}:\n${file.content.trim()}${file.cut ? `\n[${file.display} was cut short.]` : ""}`);
  const tail = omitted.length ? [`[Left out for length: ${omitted.join(", ")}.]`] : [];
  return [LITTLEWHALE_INTRO, ...blocks, ...tail].join("\n\n");
}

/**
 * LittleWhale's addition for nested instruction files, after a tool result or as a message.
 * @param {{ display: string, content: string }[]} files
 * @returns {string}  without a leading blank line
 */
export function littlewhaleNested(files) {
  return `<system-reminder>\n${files.map((file) => `Instructions for ${dirname(file.display)}/, from ${file.display}:\n${file.content.trim()}`).join("\n\n")}\n</system-reminder>`;
}
