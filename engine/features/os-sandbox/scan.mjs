// The environment's safety scan before a sandboxed launch: a walk of the folder that finds what would let a command
// reach past the sandbox through a file it may open. Two kinds of finding: a host channel (a socket, a pipe, a
// device, a folder another file system is mounted on, or a folder the walk cannot read), which stops the walk; and
// regular files hard-linked from outside the folder (as pnpm links `node_modules` from its store), which are counted:
// a write to one changes a file another project shares. The walk is bounded by a number of entries and a time, past
// which it says it is incomplete. `createScanner` reuses one walk's answer for a while, so a shell call does not walk
// the tree each time. It reads the folder and changes nothing.
//
// Ported from Unsloth Studio (AGPL-3.0, commit 2453070), studio/backend/core/inference/os_sandbox.py
// `_walk_for_host_channels`, `scan_workdir_for_host_channels`: the checks, their wording, the budget, and the
// one-minute recheck of an overrun.
import { lstatSync, readdirSync } from "node:fs";
import { join } from "node:path";

/** Entries the scan visits before it gives up (Unsloth Studio's `WORKDIR_SCAN_ENTRIES`). */
export const SCAN_MAX_ENTRIES = 50_000;

/** Seconds the scan runs before it gives up (Unsloth Studio's `WORKDIR_SCAN_SECONDS`). */
export const SCAN_SECONDS = 5;

/**
 * How long one scan's answer is reused, in milliseconds: shell calls within it are not scanned again. Unsloth
 * Studio rechecks an overrun folder at most once a minute (`OVERRUN_RECHECK_SECONDS`); the engine reuses every
 * answer as long, so a large tree is walked at most once a minute.
 */
export const SCAN_REUSE_MS = 60_000;

/**
 * What a scan found.
 * @typedef {object} ScanResult
 * @property {string | null} channel  the host channel found, in Unsloth Studio's words (`contains a device or IPC node: <path>`)
 * @property {{ count: number, example: string | null }} outsideLinks  regular files hard-linked from outside the folder
 * @property {boolean} complete  false when the budget ran out first: then nothing is known of the rest
 * @property {number} entries  entries visited
 * @property {number} ms  how long the walk took
 */

/**
 * Walk a folder for host channels and files hard-linked from outside it.
 * @param {string} root  the environment's real path
 * @param {{ maxEntries?: number, seconds?: number, now?: () => number, skip?: string | null }} [budget]  skip: a folder in it
 *   that only the run's own commands write, whose sockets and pipes are therefore theirs; not walked
 * @returns {ScanResult}
 */
export function scanEnvironment(root, { maxEntries = SCAN_MAX_ENTRIES, seconds = SCAN_SECONDS, now = () => performance.now(), skip = null } = {}) {
  const started = now();
  const deadline = started + seconds * 1000;
  let entries = 0;
  /** Hard-linked files by device and inode: how many of their links are inside, of how many in all. */
  const links = new Map();
  const done = (fields) => ({ channel: null, outsideLinks: { count: 0, example: null }, complete: true, entries, ms: now() - started, ...fields });
  let rootInfo;
  try {
    rootInfo = lstatSync(root);
  } catch {
    return done({ channel: `${root} cannot be fully inspected` });
  }
  const pending = [{ path: root, dev: rootInfo.dev }];
  while (pending.length) {
    const { path: folder, dev } = pending.pop();
    let names;
    try {
      names = readdirSync(folder);
    } catch {
      return done({ channel: `${folder} cannot be fully inspected` });
    }
    for (const name of names) {
      entries += 1;
      if (entries > maxEntries || now() > deadline) return done({ complete: false });
      const path = join(folder, name);
      if (path === skip) continue;
      let info;
      try {
        info = lstatSync(path);
      } catch {
        return done({ channel: `changed during its safety scan: ${path}` });
      }
      if (info.isSymbolicLink()) continue;
      if (info.isDirectory()) {
        if (info.dev !== dev) return done({ channel: `contains a nested host mount: ${path}` });
        pending.push({ path, dev });
        continue;
      }
      if (!info.isFile()) return done({ channel: `contains a device or IPC node: ${path}` });
      if (info.nlink > 1) {
        const key = `${info.dev}:${info.ino}`;
        const found = links.get(key) ?? { seen: 0, total: info.nlink, path };
        found.seen += 1;
        links.set(key, found);
      }
    }
  }
  const outside = [...links.values()].filter(({ seen, total }) => seen < total);
  return done({ outsideLinks: { count: outside.length, example: outside[0]?.path ?? null } });
}

/**
 * A scanner that walks the folder at most once per `reuseMs` and gives the last answer in between.
 * @param {{ root: string, reuseMs?: number, now?: () => number, scan?: (root: string) => ScanResult }} input
 * @returns {{ get: () => { result: ScanResult, fresh: boolean } }}  fresh: this call walked the folder
 */
export function createScanner({ root, reuseMs = SCAN_REUSE_MS, now = () => performance.now(), scan = scanEnvironment }) {
  let last = null;
  return {
    get() {
      if (last && now() - last.at < reuseMs) return { result: last.result, fresh: false };
      last = { at: now(), result: scan(root) };
      return { result: last.result, fresh: true };
    },
  };
}
