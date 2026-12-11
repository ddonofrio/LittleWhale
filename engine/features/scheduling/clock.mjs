// A clock whose time moves only when its owner moves it, for an engine under test (`createEngine({ clock })`): its
// timers fire, in time order, when `advance` passes their time. It is the engine's clock interface (`now`,
// `setTimeout`, `clearTimeout`) and nothing else; the system's clock is host/schedules.mjs `systemClock`.

/**
 * A clock that starts at `start` and moves only with `advance` or `set`.
 * @param {number} [start]  milliseconds since the epoch
 * @returns {{ now: () => number, setTimeout: (fn: Function, ms: number) => number, clearTimeout: (id: number) => void,
 *   advance: (ms: number) => void, set: (time: number) => void, pending: () => number }}
 */
export function manualClock(start = Date.parse("2026-12-11T09:00:00.000Z")) {
  let now = start;
  let serial = 0;
  /** Timers by id: when each fires and what it calls. */
  const timers = new Map();

  const run = (until) => {
    while (true) {
      const due = [...timers.entries()].filter(([, timer]) => timer.at <= until).sort((a, b) => a[1].at - b[1].at || a[0] - b[0])[0];
      if (!due) break;
      const [id, timer] = due;
      timers.delete(id);
      now = Math.max(now, timer.at);
      timer.fn();
    }
    now = until;
  };

  return {
    now: () => now,
    setTimeout(fn, ms) {
      const id = ++serial;
      timers.set(id, { at: now + Math.max(0, Number(ms) || 0), fn });
      return id;
    },
    clearTimeout(id) {
      timers.delete(id);
    },
    /** Move time forward by `ms`, firing each timer it passes. */
    advance(ms) {
      run(now + ms);
    },
    /** Move time to `time` (not back), firing each timer it passes. */
    set(time) {
      run(Math.max(now, time));
    },
    /** How many timers wait. */
    pending: () => timers.size,
  };
}
