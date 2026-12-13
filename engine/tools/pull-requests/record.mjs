// A pull request's record, as text: the `<NNNN>-<slug>.md` file (front matter, `# <title>`, the description, and
// `## Files` with one line per file) written and read back, the rewrite of its state, and the `.diff` file's text,
// cut at a named limit. Front matter values are written as JSON, which YAML reads too, so a title or a path with any
// character reads back as it was. Pure: the engine's host reads and writes the files (host/pull-requests.mjs).

/** The front matter's fields, in the order they are written. */
export const FIELDS = ["number", "title", "state", "branch", "base", "baseCommit", "commit", "repository", "author", "createdAt", "updatedAt", "files", "additions", "deletions"];

/** The front matter's fields a record must hold as text to be read: the results show each of them. */
const TEXT_FIELDS = ["branch", "base", "baseCommit", "commit", "repository", "author", "createdAt", "updatedAt"];

/** The states a pull request is in: waiting for review, its change in the base branch, or its branch gone unmerged. */
export const STATES = ["open", "merged", "closed"];

/** The most of a commit's patch a `.diff` file keeps: a diff past it is no change one review can hold. */
export const MAX_DIFF_BYTES = 2 * 1024 * 1024;

/** The last line of a `.diff` file cut at `MAX_DIFF_BYTES`. */
export const DIFF_CUT_LINE = `[The diff was cut here: it is longer than ${MAX_DIFF_BYTES} bytes. Read the whole change with git show on the branch.]`;

/** The heading of the record's list of files. */
const FILES_HEADING = "\n\n## Files\n\n";

/**
 * @typedef {object} PullRequestRecord
 * @property {number} number
 * @property {string} title
 * @property {"open" | "merged" | "closed"} state
 * @property {string} branch
 * @property {string} base  the branch it starts from
 * @property {string} baseCommit
 * @property {string} commit
 * @property {string} repository  the path of the repository it belongs to
 * @property {string} author  `Name <email>`
 * @property {string} createdAt  ISO time
 * @property {string} updatedAt
 * @property {import("./numstat.mjs").FileChange[]} files
 * @property {number} [additions]
 * @property {number} [deletions]
 * @property {string} body  the description
 */

/**
 * A file's line in a record and in a tool's result.
 * @param {import("./numstat.mjs").FileChange} file
 * @returns {string}
 */
export function fileLine(file) {
  return file.additions === null || file.deletions === null ? `${file.path} (binary)` : `${file.path} (+${file.additions} −${file.deletions})`;
}

/**
 * The text of a record's `.md` file.
 * @param {PullRequestRecord} record
 * @returns {string}
 */
export function recordText(record) {
  const additions = record.files.reduce((sum, file) => sum + (file.additions ?? 0), 0);
  const deletions = record.files.reduce((sum, file) => sum + (file.deletions ?? 0), 0);
  const values = { ...record, files: record.files.map((file) => file.path), additions, deletions };
  const front = FIELDS.map((field) => `${field}: ${JSON.stringify(values[field])}`).join("\n");
  const files = record.files.map((file) => `- ${fileLine(file)}`).join("\n");
  return `---\n${front}\n---\n\n# ${record.title}\n\n${record.body.trim()}${FILES_HEADING}${files}\n`;
}

/**
 * A record read back from its `.md` text, or null when the text is not a record.
 * @param {string} text
 * @returns {PullRequestRecord | null}
 */
export function parseRecord(text) {
  const match = /^---\n([\s\S]*?)\n---\n\n# ([^\n]*)\n\n([\s\S]*)$/.exec(String(text));
  if (!match) return null;
  const values = {};
  for (const line of match[1].split("\n")) {
    const field = /^(\w+): (.*)$/.exec(line);
    if (!field) continue;
    try {
      values[field[1]] = JSON.parse(field[2]);
    } catch {
      return null;
    }
  }
  if (!Number.isInteger(values.number) || typeof values.title !== "string" || !STATES.includes(values.state)) return null;
  // A record a person edited may miss a field the results show; it is skipped rather than break every list.
  if (TEXT_FIELDS.some((field) => typeof values[field] !== "string")) return null;
  const rest = match[3];
  const at = rest.lastIndexOf(FILES_HEADING);
  const body = at === -1 ? rest.trim() : rest.slice(0, at);
  const lines = at === -1 ? [] : rest.slice(at + FILES_HEADING.length).split("\n").filter(Boolean);
  const counted = new Map();
  for (const line of lines) {
    const item = /^- (.*) \((?:\+(\d+) −(\d+)|binary)\)$/.exec(line);
    if (item) counted.set(item[1], item[2] === undefined ? { additions: null, deletions: null } : { additions: Number(item[2]), deletions: Number(item[3]) });
  }
  const paths = Array.isArray(values.files) ? values.files.filter((path) => typeof path === "string") : [];
  const files = paths.map((path) => ({ path, ...(counted.get(path) ?? { additions: null, deletions: null }) }));
  return { ...values, files, body };
}

/**
 * A record's text with its state and update time rewritten.
 * @param {string} text
 * @param {"open" | "merged" | "closed"} state
 * @param {string} updatedAt  ISO time
 * @returns {string}
 */
export function withState(text, state, updatedAt) {
  const end = text.indexOf("\n---\n", 4);
  const front = text.slice(0, end).replace(/^state: .*$/m, `state: ${JSON.stringify(state)}`).replace(/^updatedAt: .*$/m, `updatedAt: ${JSON.stringify(updatedAt)}`);
  return front + text.slice(end);
}

/**
 * The text of a record's `.diff` file: the patch, cut at a line end within `MAX_DIFF_BYTES`, with a last line
 * saying so.
 * @param {string} patch
 * @returns {string}
 */
export function storedDiff(patch) {
  const bytes = Buffer.from(String(patch), "utf8");
  if (bytes.length <= MAX_DIFF_BYTES) return String(patch);
  let kept = bytes.subarray(0, MAX_DIFF_BYTES).toString("utf8");
  if (kept.endsWith("�")) kept = kept.slice(0, -1);
  const end = kept.lastIndexOf("\n");
  return `${end === -1 ? "" : kept.slice(0, end + 1)}${DIFF_CUT_LINE}\n`;
}
