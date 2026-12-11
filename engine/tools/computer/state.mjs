// Each session's computer-use state, in memory, so a restart asks again: whether the user gave the go-ahead and when
// it was last used, the apps the session may use, the coordinates its model answers in, the screenshot its model last
// saw, where the tool left the pointer, and whether the user stopped it. A stop is never forgotten to make room. It
// does nothing on the desktop and holds no lock (control.mjs).
//
// Ported from Unsloth Studio (AGPL-3.0, commit 2453070ae4802f4e14ecffd10e593c613a1f70f8),
// studio/backend/state/computer_use.py; a chat there is an agent session here.

/** At most this many sessions are remembered; stopped ones are kept beyond it (computer_use.py `_MAX_SESSIONS`). */
export const MAX_SESSIONS = 64;

/**
 * @typedef {{ granted: boolean, apps: Set<string>, used: number, coordinates: "pixels" | "grid", frame: import("./screen.mjs").Frame | null,
 *   display: number | null, pointer: [number, number] | null, stopped: "" | "pointer" | "switch" }} Session
 */

/**
 * The state of one node's sessions.
 * @param {{ now: () => number, grantIdleMs: number }} options
 */
export function createState({ now, grantIdleMs }) {
  /** @type {Map<string, Session>} */
  const sessions = new Map();
  let halts = 0;

  /** A session's state, made when first asked for; the least recently used unstopped ones go past the cap. */
  const session = (key) => {
    let found = sessions.get(key);
    if (found) {
      sessions.delete(key);
      sessions.set(key, found);
      return found;
    }
    found = { granted: false, apps: new Set(), used: 0, coordinates: "pixels", frame: null, display: null, pointer: null, stopped: "" };
    sessions.set(key, found);
    // A stop outlives eviction: forgetting it would let a session without approvals carry on.
    const idle = [...sessions.entries()].filter(([other, state]) => !state.stopped && other !== key).map(([other]) => other);
    for (const old of idle.slice(0, Math.max(0, sessions.size - MAX_SESSIONS))) sessions.delete(old);
    return found;
  };

  return {
    session,
    /** Whether a session has the go-ahead; past the idle time it lapses, with the apps it allowed. */
    isGranted(key) {
      const found = sessions.get(key);
      if (!found?.granted) return false;
      if (now() - found.used > grantIdleMs) {
        found.granted = false;
        found.apps.clear();
        return false;
      }
      return true;
    },
    grant(key) {
      const found = session(key);
      found.granted = true;
      found.used = now();
    },
    touch(key) {
      session(key).used = now();
    },
    revoke(key) {
      const found = sessions.get(key);
      if (!found) return;
      found.granted = false;
      found.apps.clear();
      found.frame = null;
    },
    /** The user took control back: the go-ahead is withdrawn and the session refuses until the user approves a call. */
    stop(key) {
      this.revoke(key);
      session(key).stopped = "pointer";
    },
    isStopped(key) {
      return Boolean(sessions.get(key)?.stopped);
    },
    resume(key) {
      const found = sessions.get(key);
      if (found) found.stopped = "";
    },
    /** Every stopped session may use the computer again; their go-ahead stays withdrawn. */
    resumeAll() {
      let count = 0;
      for (const found of sessions.values()) {
        if (!found.stopped) continue;
        found.stopped = "";
        count++;
      }
      return count;
    },
    /** How many times running calls were told to end; a call counted before it ran ends when this changes. */
    halts: () => halts,
    /** Every session asks again and stays stopped, and running calls end. */
    revokeAll() {
      halts++;
      let count = 0;
      for (const found of sessions.values()) {
        found.stopped ||= "switch";
        if (!found.granted) continue;
        found.granted = false;
        found.apps.clear();
        found.frame = null;
        count++;
      }
      return count;
    },
  };
}
