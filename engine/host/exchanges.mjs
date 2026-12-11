// The gateway's reports of a node's model requests, kept until the runtime asks for them: the cost-accounting
// feature marks each request with an id (a request field), and once the runtime has read the answer it asks the host
// what the provider reported for that id (bridge request `usage`). A report that has not arrived yet is waited for,
// a bounded time, since the gateway reports an exchange only after the runtime has read its end. Reports nobody asks
// for are dropped after a while. Plain state, no I/O: index.mjs feeds it the gateway's summaries.

/** The request field a feature sets to an id of its own, by which the host finds the gateway's report of that request. */
export const EXCHANGE_FIELD = "usageId";

/** Longest wait for a report the runtime asks for before it has arrived, in milliseconds. */
export const USAGE_WAIT_MS = 2_000;

/** How long a report nobody asked for is kept, in milliseconds. */
export const USAGE_KEEP_MS = 60_000;

/**
 * A ledger of one node's exchange reports, by the id a request field gave them.
 * @param {{ field?: string, waitMs?: number, keepMs?: number, now?: () => number, setTimeout?: Function, clearTimeout?: Function }} options
 */
export function createExchangeLedger({ field = EXCHANGE_FIELD, waitMs = USAGE_WAIT_MS, keepMs = USAGE_KEEP_MS, now = Date.now, setTimeout: later = setTimeout, clearTimeout: cancel = clearTimeout }) {
  /** Reports that arrived, by id, with when. */
  const reports = new Map();
  /** Askers waiting for a report, by id. */
  const waiting = new Map();

  /** What the runtime is told of one report. */
  const answerOf = (summary) => ({ usage: summary.usage ?? null, route: summary.route ?? null, model: summary.model ?? null, status: summary.status ?? 0, purpose: summary.purpose ?? null });

  const prune = () => {
    const limit = now() - keepMs;
    for (const [id, entry] of reports) if (entry.at < limit) reports.delete(id);
  };

  return {
    /**
     * Take one gateway summary. Summaries without the field's id are not kept.
     * @param {{ fields?: Record<string, unknown>, usage?: object | null }} summary
     */
    record(summary) {
      const id = summary?.fields?.[field];
      if (typeof id !== "string" || !id) return;
      const waiter = waiting.get(id);
      if (waiter) {
        waiting.delete(id);
        cancel(waiter.timer);
        waiter.resolve(answerOf(summary));
        return;
      }
      prune();
      reports.set(id, { summary, at: now() });
    },
    /**
     * The report of one request: at once when it arrived, else when it does, else null after the wait.
     * @param {{ id: string, wait?: boolean }} params  `wait: false` answers at once
     * @returns {Promise<{ usage: object | null, route: string | null, model: string | null, status: number, purpose: string | null } | null>}
     */
    take({ id, wait = true } = {}) {
      if (typeof id !== "string" || !id) return Promise.resolve(null);
      const entry = reports.get(id);
      if (entry) {
        reports.delete(id);
        return Promise.resolve(answerOf(entry.summary));
      }
      if (!wait || waiting.has(id)) return Promise.resolve(null);
      return new Promise((resolve) => {
        const timer = later(() => {
          waiting.delete(id);
          resolve(null);
        }, waitMs);
        timer?.unref?.();
        waiting.set(id, { resolve, timer });
      });
    },
    /** Answer every waiting asker with null and forget every report: the node closed. */
    close() {
      for (const waiter of waiting.values()) {
        cancel(waiter.timer);
        waiter.resolve(null);
      }
      waiting.clear();
      reports.clear();
    },
    /** How many reports are kept and askers wait, for tests. */
    size: () => ({ reports: reports.size, waiting: waiting.size }),
  };
}
