// Reading `git diff --numstat -z`: each file a commit changes, with the lines it adds and removes (null for a binary
// file, which git counts as "-"). A rename, which `--no-renames` normally prevents, is read as its new path. Pure.

/**
 * @typedef {object} FileChange
 * @property {string} path
 * @property {number | null} additions  null for a binary file
 * @property {number | null} deletions
 */

/**
 * The files of a `--numstat -z` output.
 * @param {string} output
 * @returns {FileChange[]}
 */
export function parseNumstat(output) {
  const fields = String(output).replace(/^\n+/, "").split("\0");
  const files = [];
  for (let index = 0; index < fields.length; index++) {
    const field = fields[index].replace(/^\n+/, "");
    if (!field) continue;
    const match = /^(-|\d+)\t(-|\d+)\t([\s\S]*)$/.exec(field);
    if (!match) continue;
    let path = match[3];
    // A rename: the counts end with an empty path, and the old and new paths follow as their own fields.
    if (path === "") {
      path = fields[index + 2] ?? "";
      index += 2;
    }
    if (!path) continue;
    const count = (value) => (value === "-" ? null : Number(value));
    files.push({ path, additions: count(match[1]), deletions: count(match[2]) });
  }
  return files;
}

/**
 * The lines all files add and remove; a binary file counts none.
 * @param {{ additions: number | null, deletions: number | null }[]} files
 * @returns {{ additions: number, deletions: number }}
 */
export function totals(files) {
  return files.reduce((sum, file) => ({ additions: sum.additions + (file.additions ?? 0), deletions: sum.deletions + (file.deletions ?? 0) }), { additions: 0, deletions: 0 });
}
