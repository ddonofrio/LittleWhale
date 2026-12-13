// Reading `git status --porcelain=v1 -z`: how many files have changes that are not committed, tracked or untracked,
// which `pull_request_start` stashes and names in its result. A rename or a copy is one file. Pure.

/**
 * The files a `status --porcelain=v1 -z` output names.
 * @param {string} output
 * @returns {number}
 */
export function changedFiles(output) {
  const entries = String(output).split("\0");
  let count = 0;
  for (let index = 0; index < entries.length; index++) {
    const entry = entries[index];
    if (entry.length < 4) continue;
    count++;
    // A rename or a copy is followed by the path it came from, as an entry of its own.
    if (entry[0] === "R" || entry[0] === "C") index++;
  }
  return count;
}
