// The ledger of a node's sends: which turn of the lead answers each message the client sent. Every send reaches
// the runtime at once, as a prompt the lead's inbox holds until a turn claims it; what happens to a message sent
// while the lead works (it waits for the next turn, joins the current one, or supersedes it) is the runtime's
// decision, and this ledger only follows the lead's session log to see where each message went. It does not talk
// to the runtime and builds no answer text: host/node.mjs feeds it events and turns what it settles into answers.

/** How many ended turns are kept for a send whose prompt was acknowledged after its turn ended. */
export const KEPT_TURNS = 8;

/**
 * Apply one `agent/inbox/spliced` entry to a list of pending message ids, as DeepSeek Harness's inbox projection
 * does: remove `removedCount` ids at `start`, insert the new ones there. Positions past the end are clamped.
 * @param {string[]} list
 * @param {{ start?: number, removedCount?: number, inserted?: { id: string }[] }} splice
 * @returns {string[]}  the ids removed
 */
export function applySplice(list, splice) {
  const start = Math.max(0, Math.min(Number.isInteger(splice.start) ? splice.start : list.length, list.length));
  const inserted = (splice.inserted ?? []).map((message) => String(message?.id));
  return list.splice(start, Math.max(0, splice.removedCount ?? 0), ...inserted);
}

/**
 * Whether a turn's work goes on in the next one: a feature that starts it says so with a `plugin:littlewhale/…` record
 * whose data holds `turnContinues: true`, written before the turn's `turn/end`. The next turn then answers what this
 * one was sent. (A turn one of whose replies was cut by the token limit counts as cut to its end, whatever follows.)
 * @param {{ type: string, data: any }[]} events  the turn's
 * @returns {boolean}
 */
export const continues = (events) => events.some((event) => String(event.type).startsWith("plugin:littlewhale/") && event.data?.turnContinues === true);

/**
 * A new ledger for one lead session.
 * @returns {{
 *   add: (send: Send) => void,
 *   acknowledge: (send: Send, messageId: string) => void,
 *   event: (event: { type: string, data: any }) => void,
 *   idle: () => void,
 *   drop: (send: Send) => void,
 *   pending: () => Send[],
 *   received: (send: Send) => boolean,
 * }}
 */
export function createSendLedger() {
  /** The lead's pending message ids, per list, as its log tells. */
  const inbox = { "next-turn": [], "next-step": [] };
  /** Ids the lead's inbox received. */
  const receivedIds = new Set();
  /** Id → the turn that claimed it. */
  const claims = new Map();
  /** The turn under way: its number and its events from `turn/start`. */
  let open = null;
  /** Claims made while no turn was open, given to the next turn that starts. */
  let unplaced = [];
  /** The events of the turns whose work goes on in the next one, which has not started yet, and what they were sent. */
  let carried = null;
  /** Ended turns' events, by number, kept for sends acknowledged late. */
  const ended = new Map();
  /** @type {Send[]} */
  const sends = [];

  const settle = (send, outcome) => {
    const index = sends.indexOf(send);
    if (index < 0) return;
    sends.splice(index, 1);
    send.settle(outcome);
  };
  const settleTurn = (turn, events) => {
    for (const send of [...sends]) {
      if (send.messageId !== null && claims.get(send.messageId) === turn) settle(send, { kind: "turn", events });
    }
  };

  return {
    add(send) {
      sends.push(send);
    },
    acknowledge(send, messageId) {
      send.messageId = messageId;
      const turn = claims.get(messageId);
      if (turn !== undefined && ended.has(turn)) settle(send, { kind: "turn", events: ended.get(turn) });
    },
    event(event) {
      const data = event?.data ?? {};
      if (event?.type === "agent/inbox/spliced") {
        const list = inbox[data.target];
        if (!list) return;
        for (const message of data.inserted ?? []) receivedIds.add(String(message?.id));
        const removed = applySplice(list, data);
        // A removal without an outcome is a claim: the step being prepared takes the message.
        if (data.outcome === undefined) {
          for (const id of removed) {
            if (open) claims.set(id, open.turn);
            else unplaced.push(id);
          }
        }
        if (open) open.events.push(event);
        return;
      }
      if (event?.type === "turn/start") {
        open = { turn: data.turn, events: [...(carried?.events ?? []), event] };
        for (const id of [...unplaced, ...(carried?.ids ?? [])]) claims.set(id, data.turn);
        unplaced = [];
        carried = null;
        return;
      }
      if (!open) return;
      open.events.push(event);
      if (event.type !== "turn/end") return;
      const { turn, events } = open;
      open = null;
      if (continues(events.slice(events.findLastIndex((item) => item.type === "turn/start")))) {
        carried = { turn, events, ids: [...claims].filter(([, by]) => by === turn).map(([id]) => id) };
        return;
      }
      ended.set(turn, events);
      for (const old of [...ended.keys()].slice(0, Math.max(0, ended.size - KEPT_TURNS))) ended.delete(old);
      settleTurn(turn, events);
    },
    idle() {
      // The turn that was to go on with the work never started, as when the user stopped it just then.
      if (carried) {
        const { turn, events } = carried;
        carried = null;
        ended.set(turn, events);
        settleTurn(turn, events);
      }
      // A message the lead received and no longer holds, which no turn claimed, was taken out of its queue.
      for (const send of [...sends]) {
        const id = send.messageId;
        if (id === null || !receivedIds.has(id) || claims.has(id)) continue;
        if (inbox["next-turn"].includes(id) || inbox["next-step"].includes(id)) continue;
        settle(send, { kind: "removed" });
      }
    },
    drop(send) {
      const index = sends.indexOf(send);
      if (index >= 0) sends.splice(index, 1);
    },
    pending: () => [...sends],
    received: (send) => send.messageId !== null && receivedIds.has(send.messageId),
  };
}

/**
 * One message the client sent and waits on.
 * @typedef {{ messageId: string | null, interrupted: boolean, settle: (outcome: { kind: "turn", events: object[] } | { kind: "removed" }) => void }} Send
 */
