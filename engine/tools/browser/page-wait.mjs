// How long to wait for a page to settle after an action: until the requests the action started have closed and the
// page has been quiet for a moment, or it moved to another document, or a cap passed. A plain function over the
// callbacks it is given; the plugin gives it the page's status and the clock.
//
// Ported from Unsloth Studio (AGPL-3.0, commit 2453070ae4802f4e14ecffd10e593c613a1f70f8):
// studio/frontend/src/features/browser/agent/page-wait.ts, unchanged but for its types.

/** How often the page's status is read, in milliseconds (`POLL_MS`). */
export const POLL_MS = 120;

/**
 * @typedef {object} PageWait
 * @property {number} maxMs  give up after about this long (one more status call can run past it)
 * @property {number} changingMaxMs  a page that keeps changing with no request open is waited on only this long
 * @property {number} quietMs
 * @property {number} [idleQuietMs]  enough quiet when the page counts its requests and none was open during the wait
 * @property {() => number} now
 * @property {(ms: number) => Promise<unknown>} sleep
 * @property {() => Promise<{ requests?: number, quietMs?: number } | null>} status  open requests started since the
 *   action, and how long the page has been quiet; null when it did not answer
 * @property {() => boolean} moved
 * @property {() => boolean} [aborted]
 */

/**
 * Wait for a page (page-wait.ts `waitForPage`).
 * @param {PageWait} wait
 * @returns {Promise<"settled" | "loading" | "moved">}  `loading`: requests were still open at `maxMs`
 */
export async function waitForPage(wait) {
  const started = wait.now();
  // After a request closes, quiet and the changing-page allowance count from then: its work comes after it.
  let free = null;
  let opened = false;
  let counted = true;
  while (!wait.aborted?.()) {
    if (wait.moved()) return "moved";
    const status = await wait.status();
    if (!status) return "settled";
    const loading = (status.requests ?? 0) > 0;
    const now = wait.now();
    const waited = now - started;
    if (loading) opened = true;
    if (status.requests === undefined) counted = false;
    free = loading ? null : (free ?? (opened ? now : started));
    const quiet = opened && free !== null ? Math.min(status.quietMs ?? 0, now - free) : (status.quietMs ?? 0);
    const needed = opened || !counted ? wait.quietMs : Math.min(wait.quietMs, wait.idleQuietMs ?? wait.quietMs);
    if (free !== null && (quiet >= needed || now - free >= wait.changingMaxMs)) return "settled";
    if (waited >= wait.maxMs) return loading ? "loading" : "settled";
    await wait.sleep(POLL_MS);
  }
  return "settled";
}
