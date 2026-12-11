// Files a client gives with a message (`node.send({ files })`), as the text blocks the runtime receives: each file one
// block in Unsloth Studio's wrapper (studio/frontend/src/features/chat/utils/pasted-text.ts `attachmentContentText`,
// AGPL-3.0, commit 2453070), `<attachment name=NAME>\nTEXT\n</attachment>`. Turning a document into text is the
// client's job; what the agent reads of a file (inline, a note with its path, cut to fit) is the
// attachments-in-context feature's. Pure: it checks and builds values.

/** Characters a file's name may not hold in the wrapper: a line break or the tag's end. */
const UNSAFE_NAME = /[\r\n<>]/g;

/**
 * A file's name as the wrapper carries it.
 * @param {string} name
 * @returns {string}
 */
export function attachmentName(name) {
  return String(name).replace(UNSAFE_NAME, " ").trim();
}

/**
 * The problem with the files of a message, or null when they can be sent.
 * @param {unknown} files
 * @returns {string | null}
 */
export function filesProblem(files) {
  if (files === undefined) return null;
  if (!Array.isArray(files)) return "A message's files must be a list of { name, text }.";
  for (const [index, file] of files.entries()) {
    if (!file || typeof file !== "object") return `File ${index + 1} of the message is not { name, text }.`;
    if (typeof file.name !== "string" || !attachmentName(file.name)) return `File ${index + 1} of the message needs a name.`;
    if (typeof file.text !== "string") return `The file "${file.name}" needs its text; turn a document into text before sending it.`;
  }
  return null;
}

/**
 * The text block one file is sent as.
 * @param {{ name: string, text: string }} file
 * @returns {{ type: "text", text: string }}
 */
export function attachmentBlock(file) {
  return { type: "text", text: `<attachment name=${attachmentName(file.name)}>\n${file.text}\n</attachment>` };
}
