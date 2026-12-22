// The waits for providers that are away, apart from the runtime: which requests are waiting, for how long, when each is
// sent again, and what a person is told of it. A failed request of anyone comes to `onFailure`, which answers once it
// may be sent again. A host that cannot be reached is probed every 3 s (one that answers the first probe is not away: its
// failure goes on to the retries). A host that answers that it is not serving now cannot be probed, so the request is
// its own probe: it is sent again after `resendDelayMs`. While the answer is again "away" (rule.mjs `awayWay`), of either
// way, the same wait goes on, and `minutes` counts from its start.
//
// Each requester has a wait of its own, with its records. The waits for one provider are one outage, which the person is
// told of once: when it starts, and when the first of them is over, which sends the others' requests at once.
import { awayWay, offlineText, POLL_MS, resendDelayMs, restoredText, waitMs } from "./rule.mjs";

/** Wait, or less when `back` aborts, which says the provider is back; false when `signal` aborted. */
function sleep(ms, signal, back) {
  if (signal.aborted || back.aborted) return Promise.resolve(!signal.aborted);
  return new Promise((resolve) => {
    const end = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", end);
      back.removeEventListener("abort", end);
      resolve(!signal.aborted);
    };
    const timer = setTimeout(end, ms);
    signal.addEventListener("abort", end, { once: true });
    back.addEventListener("abort", end, { once: true });
  });
}

/** A failure as a record holds it. */
const shown = (failure) => ({ code: failure.code, ...(failure.status === undefined ? {} : { status: failure.status }), message: String(failure.message ?? "").slice(0, 500) });

/**
 * @param {object} input
 * @param {number | null} input.minutes  the longest wait; 0 waits for nothing, null has no limit
 * @param {(provider: string) => ((signal: AbortSignal) => Promise<{ reachable: boolean, reason: string | null }>) | null} input.reach
 *   the probe of a provider's host, or null when it has none
 * @param {(session: object, data: object) => void} input.record  write a record in a session's log
 * @param {(level: string, text: string) => void} input.notice  tell the person
 * @param {AbortSignal} input.lifetime  ends every wait
 * @returns {{ onFailure: (request: object) => Promise<"retry" | "pass" | "stopped" | "expired">, restored: (key: string) => void, drop: (key: string) => void }}
 *   `restored`: a requester's request went through; `drop`: a requester is gone
 */
export function createWaits({ minutes, reach, record, notice, lifetime }) {
  const limit = waitMs(minutes);
  /** The waits in progress, by requester: an agent's session id, or a side request's id. */
  const waits = new Map();
  /** The outages in progress, by provider: the waits for it, and what aborts when it is back. */
  const outages = new Map();

  const note = (wait, data) => record(wait.session, { ...data, who: wait.who, ...wait.place, provider: wait.provider });

  /** Count a wait in its provider's outage, telling the person when it is the first. */
  const join = (wait, way) => {
    let outage = outages.get(wait.provider);
    if (!outage) {
      outages.set(wait.provider, (outage = { waits: new Set(), back: new AbortController() }));
      notice("warn", offlineText(wait.model, way));
    }
    outage.waits.add(wait);
    wait.outage = outage;
  };

  /** Forget a wait. An outage nobody waits for any more is over without a word: nothing says the provider is back. */
  const drop = (key) => {
    const wait = waits.get(key);
    if (!wait) return;
    waits.delete(key);
    wait.outage.waits.delete(wait);
    if (!wait.outage.waits.size && outages.get(wait.provider) === wait.outage) outages.delete(wait.provider);
  };

  /** The provider answers a requester again: its wait is over, and so is the outage for everyone. */
  const restored = (key) => {
    const wait = waits.get(key);
    if (!wait) return;
    const { outage } = wait;
    const first = outages.get(wait.provider) === outage;
    drop(key);
    note(wait, { state: "restored", waitedMs: Date.now() - wait.started });
    if (!first) return;
    outages.delete(wait.provider);
    // The others' requests that are on their way may still bring an answer of before.
    for (const other of outage.waits) other.stale = !other.sleeping;
    outage.back.abort();
    notice("info", restoredText(wait.model));
  };

  /**
   * What to do with a failed request, once the provider may serve it again.
   * @param {{ key: string, session: object, who: string, place: object, provider: string, model: string, failure: object, signal: AbortSignal }} request
   *   `place`: what else its records say of it
   * @returns {Promise<"retry" | "pass" | "stopped" | "expired">}
   */
  async function onFailure({ key, session, who, place, provider, model, failure, signal: stop }) {
    const probe = reach(provider);
    let wait = waits.get(key);
    const way = limit === 0 ? null : awayWay(failure);
    if (!way || (way === "unreachable" && !probe && !wait)) {
      // The provider answered with another failure: whatever wait there was is over, and the retries take it.
      restored(key);
      return "pass";
    }
    const signal = AbortSignal.any([stop, lifetime]);
    // A host that answers: the request is its own probe. A host that may not: the gateway's probe says.
    let answers = way === "not-serving" || !probe;
    let reason = way === "not-serving" ? shown(failure) : null;
    if (!answers) {
      const first = await probe(signal);
      if (signal.aborted) return "stopped";
      if (first.reachable && !wait) return "pass";
      answers = first.reachable;
      reason = first.reason;
    }

    if (!wait) {
      wait = { session, who, place, provider, model, started: Date.now(), resends: 0, sleeping: false, stale: false, outage: null };
      waits.set(key, wait);
      note(wait, { state: "offline", way, reason });
      join(wait, way);
    } else if (wait.stale) {
      wait.stale = false;
      return "retry";
    } else if (wait.outage.back.signal.aborted) {
      wait.resends = 0;
      join(wait, way);
    }
    wait.place = place;
    const back = wait.outage.back.signal;
    const rest = async (ms) => {
      wait.sleeping = true;
      const goesOn = await sleep(ms, signal, back);
      wait.sleeping = false;
      return goesOn;
    };
    for (;;) {
      if (back.aborted) return "retry";
      const left = limit === null ? Infinity : limit - (Date.now() - wait.started);
      if (left <= 0) {
        drop(key);
        note(wait, { state: "expired", waitedMs: Date.now() - wait.started });
        return "expired";
      }
      if (answers) {
        if (!(await rest(Math.min(resendDelayMs(wait.resends), left)))) return "stopped";
        wait.resends += 1;
        return "retry";
      }
      if (!(await rest(Math.min(POLL_MS, left)))) return "stopped";
      if (back.aborted) return "retry";
      const result = await probe(signal);
      if (signal.aborted) return "stopped";
      if (result.reachable) return "retry";
    }
  }

  return { onFailure, restored, drop };
}
