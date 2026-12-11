// The files of a `python` run's working folder, as a snapshot taken before the run and after it, which
// python.mjs's `createdFiles` compares. The walk follows Unsloth Studio's (AGPL-3.0, commit 2453070, tools.py
// `_snapshot_workdir_views`): dot folders, `node_modules`, `__pycache__`, and virtual environments are skipped; files
// deeper than four segments are not counted; the walk stops at 2,000 files or 2,000 folders. It reads the file
// system and decides nothing.
import { lstatSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

/** Studio's `_MAX_SNAPSHOT_FILES` and `_MAX_SNAPSHOT_DIRS` (tools.py:24248). */
export const SNAPSHOT_MAX_FILES = 2000;
export const SNAPSHOT_MAX_DIRS = 2000;

/** Studio's `_MAX_SANDBOX_PATH_SEGMENTS` (tools.py:24247): a reported file has at most this many segments. */
export const SNAPSHOT_MAX_SEGMENTS = 4;

/** Folders whose files would spend the walk's budget (Studio's `_SNAPSHOT_SKIP_DIRS`). */
const SKIPPED = new Set(["node_modules", "__pycache__"]);

/** Whether a folder is a virtual environment, marked by its pyvenv.cfg whatever it is named. */
function isVenv(path) {
  try {
    return statSync(join(path, "pyvenv.cfg")).isFile();
  } catch {
    return false;
  }
}

/**
 * Every regular file under a folder, by path relative to it, with its modification time and size.
 * @param {string} root  absolute
 * @returns {Map<string, [number, number]>}
 */
export function snapshotFiles(root) {
  const files = new Map();
  let folders = 0;
  const queue = [[root, ""]];
  while (queue.length) {
    const [folder, prefix] = queue.shift();
    folders += 1;
    if (folders > SNAPSHOT_MAX_DIRS) break;
    let entries;
    try {
      entries = readdirSync(folder, { withFileTypes: true });
    } catch {
      continue;
    }
    const depth = prefix ? prefix.split("/").length - 1 : 0;
    for (const entry of entries.sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const path = join(folder, entry.name);
      const relative = prefix + entry.name;
      if (entry.isDirectory()) {
        if (entry.name.startsWith(".") || SKIPPED.has(entry.name) || isVenv(path)) continue;
        // A folder at depth d holds files of d + 1 segments.
        if (depth + 1 >= SNAPSHOT_MAX_SEGMENTS) continue;
        queue.push([path, `${relative}/`]);
      } else if (entry.isFile()) {
        try {
          const info = lstatSync(path);
          files.set(relative, [info.mtimeMs, info.size]);
        } catch {
          // Gone between the listing and the stat.
        }
        if (files.size >= SNAPSHOT_MAX_FILES) return files;
      }
    }
  }
  return files;
}
