// A clock an end-to-end test sets: a file holding an ISO 8601 time, and a feature whose rows read it. The prompt
// features' plugins take `clockFile` (date-time/clock.mjs); this wraps a feature so every row it compiles gets the
// file, plus any other settings a test fixes, such as a time zone. Not a test file itself.
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * A clock file the test owns, removed when the test ends.
 * @param {import("node:test").TestContext} t
 * @param {string} iso  the time it starts at
 * @returns {Promise<{ path: string, set(iso: string): Promise<void> }>}
 */
export async function testClock(t, iso) {
  const folder = await mkdtemp(join(tmpdir(), "lw-clock-"));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const path = join(folder, "now.txt");
  await writeFile(path, iso);
  return { path, set: (next) => writeFile(path, next) };
}

/**
 * A feature whose every row reads the test's clock, with `extra` settings added to each row's configuration.
 * @param {object} feature  a feature declaration
 * @param {string} clockFile
 * @param {Record<string, unknown>} [extra]
 * @returns {object}
 */
export function withClock(feature, clockFile, extra = {}) {
  const add = (rows) => rows?.map((row) => ({ ...row, config: { ...row.config, clockFile, ...extra } }));
  return {
    ...feature,
    compile(input) {
      const out = feature.compile(input) ?? {};
      return { ...out, root: add(out.root), preset: typeof out.preset === "function" ? (agent) => add(out.preset(agent)) : add(out.preset) };
    },
  };
}
