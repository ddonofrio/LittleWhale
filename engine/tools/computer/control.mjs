// One session acts on the desktop at a time, across every node of every engine on this machine, since there is one
// desktop: a lock file held while a call runs, and a holder file that says which session acted last and when. A
// call waits up to 30 seconds for a running one; another session's hold lasts 20 seconds after its last action,
// unless the user just approved this session's call. A lock whose process has ended is taken over. It does nothing
// on the desktop.
//
// The rule is Unsloth Studio's (AGPL-3.0, commit 2453070ae4802f4e14ecffd10e593c613a1f70f8,
// studio/backend/state/computer_use.py `control`), which holds a lock of its one process; here a file holds it.
import { readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { mkdir, open } from "node:fs/promises";
import { join } from "node:path";

/** How long a call waits for another's to end, and how long another session's hold lasts (computer_use.py). */
export const CONTROL_WAIT_MS = 30_000;
export const CONTROL_HOLD_MS = 20_000;
/** How often a waiting call looks again. */
const POLL_MS = 250;

/** Said when another session holds the desktop (computer_use.py). */
export const BUSY_TEXT = "another conversation is using the computer; try again when it is done.";
/** Said when the call was stopped while it waited. */
export const STOPPED_WAITING_TEXT = "the computer action was stopped.";

/** The desktop is held by another session; the message reaches the model. */
export class ControlBusy extends Error {}

/**
 * Whether a process is running.
 * @param {number} pid
 * @returns {boolean}
 */
export function alive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error?.code === "EPERM";
  }
}

/**
 * Whether another session's hold keeps this one out (computer_use.py `control`).
 * @param {{ key: string, heldAt: number } | null} holder  who acted last
 * @param {string} key  this session
 * @param {number} now
 * @param {boolean} takeOver  the user just approved this session's call
 * @param {number} [holdMs]
 * @returns {boolean}
 */
export function heldByOther(holder, key, now, takeOver, holdMs = CONTROL_HOLD_MS) {
  return !takeOver && holder !== null && holder.key !== key && now - holder.heldAt < holdMs;
}

const readJson = (file) => {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return null;
  }
};

/**
 * The desktop's control, kept in a folder.
 * @param {{ folder: string, now: () => number, waitMs?: number, holdMs?: number }} options
 */
export function createControl({ folder, now, waitMs = CONTROL_WAIT_MS, holdMs = CONTROL_HOLD_MS }) {
  const lockFile = join(folder, "computer-control.lock");
  const holderFile = join(folder, "computer-control.json");

  /** Take the lock file, or say it is held by a live process; a dead process's lock is removed and tried again. */
  const tryLock = async () => {
    for (let tries = 0; tries < 2; tries++) {
      try {
        const handle = await open(lockFile, "wx");
        await handle.writeFile(JSON.stringify({ pid: process.pid }));
        await handle.close();
        return true;
      } catch (error) {
        if (error?.code !== "EEXIST") throw error;
      }
      const owner = readJson(lockFile);
      if (!owner || alive(owner.pid)) return false;
      try {
        unlinkSync(lockFile);
      } catch {
        // Another waiter took it over first.
      }
    }
    return false;
  };

  return {
    /**
     * Hold the desktop for one call.
     * @param {string} key  the session, unique on this machine
     * @param {{ takeOver?: boolean, signal?: AbortSignal }} [options]
     * @returns {Promise<() => void>}  releases it, keeping this session's hold
     * @throws {ControlBusy}
     */
    async acquire(key, { takeOver = false, signal } = {}) {
      await mkdir(folder, { recursive: true });
      const deadline = Date.now() + waitMs;
      while (!(await tryLock())) {
        if (signal?.aborted) throw new ControlBusy(STOPPED_WAITING_TEXT);
        if (Date.now() > deadline) throw new ControlBusy(BUSY_TEXT);
        await new Promise((resolve) => setTimeout(resolve, POLL_MS));
      }
      const unlock = () => {
        try {
          unlinkSync(lockFile);
        } catch {
          // Already gone.
        }
      };
      if (heldByOther(readJson(holderFile), key, now(), takeOver, holdMs)) {
        unlock();
        throw new ControlBusy(BUSY_TEXT);
      }
      writeFileSync(holderFile, JSON.stringify({ key, heldAt: now() }));
      return () => {
        try {
          writeFileSync(holderFile, JSON.stringify({ key, heldAt: now() }));
        } finally {
          unlock();
        }
      };
    },
  };
}
