// The clock the prompt features read the time from. In a node it is the system clock. A plugin given `clockFile`
// reads the time from that file instead (an ISO 8601 time, read at each call), so an end-to-end test can move the
// clock across midnight or past a refresh interval without waiting; compile never sets it.
import { readFileSync } from "node:fs";

/**
 * A clock: `now()` in epoch milliseconds.
 * @param {string} [clockFile]  a file holding an ISO 8601 time; the system clock when left out
 * @returns {{ now(): number }}
 */
export function createClock(clockFile) {
  if (!clockFile) return { now: () => Date.now() };
  return {
    now() {
      const time = Date.parse(readFileSync(clockFile, "utf8").trim());
      if (Number.isNaN(time)) throw new Error(`The clock file ${clockFile} does not hold an ISO 8601 time. Write one, such as 2026-12-10T08:00:00Z.`);
      return time;
    },
  };
}
