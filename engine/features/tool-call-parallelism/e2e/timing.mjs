// The timing fixture as a feature a harness adds (`features: [timingFixture(config)]`), and readers of its log.

/**
 * A feature that mounts timing-plugin.mjs with the given delays.
 * @param {{ delays?: Record<string, number>, defaultMs?: number }} config
 */
export function timingFixture(config) {
  return {
    id: "tool-timing-fixture",
    title: "Tool timing fixture",
    summary: "Slows tool calls down and records when they ran.",
    options: [],
    behaviors: [],
    compile: () => ({ root: [{ id: "littlewhale-tool-timing-fixture", name: new URL("./timing-plugin.mjs", import.meta.url).href, config }] }),
  };
}

/** Whether two recorded calls ran at the same time. */
export const overlap = (a, b) => a.start < b.end && b.start < a.end;

/** The largest number of the calls that ran at the same moment. */
export function mostAtOnce(records) {
  return Math.max(0, ...records.map((record) => records.filter((other) => other.start <= record.start && record.start < other.end).length));
}
