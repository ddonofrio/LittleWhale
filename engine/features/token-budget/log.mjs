// An index of the session log, fed by `session/event`, so the compaction features can read the event behind each
// surface node, the newest request header before an event, and the newest surface replacement, without
// DeepSeek Harness's deprecated `eventAt`. A node whose event the index never saw (a session resumed from an
// earlier process) is read positionally from `deriveMessages()` when that is unambiguous, and otherwise reported
// as unreadable. It holds no state outside the object `createLogIndex` returns.

/** Whether an event replaced surface nodes. */
const replaces = (event) => event?.surfaceOp && typeof event.surfaceOp === "object" && event.surfaceOp.op === "replace";

/**
 * A new, empty index.
 * @returns {{ observe(session: object, event: object): void, forget(session: object): void, nodes(session: object): { seq: number, event: object | null, message: object | null }[] | null,
 *   eventOf(session: object, seq: number): object | null, lastReplaceSeq(session: object): number, headerBefore(session: object, seq: number): object | null,
 *   events(session: object, from?: number): object[] }}
 */
export function createLogIndex() {
  /** Per session id: its events by seq, the newest replacement's seq, and request headers in order. */
  const sessions = new Map();
  const of = (session) => {
    const id = String(session.id);
    let state = sessions.get(id);
    if (!state) sessions.set(id, (state = { events: new Map(), lastReplace: -1, headers: [] }));
    return state;
  };

  return {
    observe(session, event) {
      if (!session || !event) return;
      const state = of(session);
      state.events.set(event.seq, event);
      if (replaces(event)) state.lastReplace = Math.max(state.lastReplace, event.seq);
      if (event.type === "request/header" && event.data?.header) state.headers.push({ seq: event.seq, header: event.data.header });
    },
    forget(session) {
      sessions.delete(String(session?.id));
    },
    eventOf(session, seq) {
      return sessions.get(String(session.id))?.events.get(seq) ?? null;
    },
    nodes(session) {
      const state = of(session);
      const seqs = session.surface.nodes;
      const known = seqs.map((seq) => state.events.get(seq) ?? null);
      if (known.every(Boolean)) return seqs.map((seq, index) => ({ seq, event: known[index], message: session.deriveEventMessage(known[index]) }));
      // A resumed session: read the messages in order when every node has one.
      const messages = session.deriveMessages();
      if (messages.length !== seqs.length) return null;
      return seqs.map((seq, index) => ({ seq, event: known[index], message: messages[index] }));
    },
    lastReplaceSeq(session) {
      return of(session).lastReplace;
    },
    headerBefore(session, seq) {
      const headers = of(session).headers;
      for (let index = headers.length - 1; index >= 0; index -= 1) if (headers[index].seq < seq) return headers[index].header;
      return null;
    },
    events(session, from = 0) {
      return [...of(session).events.values()].filter((event) => event.seq >= from).sort((a, b) => a.seq - b.seq);
    },
  };
}
