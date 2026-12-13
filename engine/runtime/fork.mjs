// A branch of a saved session, for `engine.open({ session, fork: true })`: the host's `fork` request names a stored
// session, and this plugin writes a new session that holds the saved one's log up to its last completed turn, as
// DeepSeek Harness's own session fork does (`SessionCommandController.fork` in packages/api/session-controller, which
// the SDK protocol the engine speaks does not offer). The saved session is only read, without its write lock, so it may
// be open in another node. The new session is stored and never live here: the host continues it next with
// `session/resume`. Right after the copied prefix, the branch's log holds a record of where it came from
// (`plugin:littlewhale/fork`), which the session-store feature reads. It does not continue the session, pick its
// model, or copy the saved session's subagents. Its errors are causes, without the session's id: the host names it.
import { randomUUID } from "node:crypto";
import { FORK_RECORD } from "../features/session-store/rules.mjs";
import { importDsh } from "./dsh.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-fork";

/** The bridge; the session store and its persistence are read when a fork is asked for (`ctx.get`). */
export const inject = ["littlewhale"];

/** Sent when the runtime keeps no session store, which DeepSeek Harness's `sdk` profile always mounts. */
export const NO_STORE_TEXT = "This runtime keeps no session store, so no session can be branched.";

/**
 * Where a branch of a log is cut: the last `turn/end`, with the events after it that belong to no turn, up to the
 * next turn's start, a message appended for it, or an inbox splice. Ported from DeepSeek Harness's
 * `latestCompletedPrefixBoundary` (packages/api/session-controller/src/commands.ts, MIT), which is not exported.
 * @param {{ type: string, seq: number, surfaceOp?: string }[]} events  a log, contiguous from seq 0
 * @returns {number | undefined}  the inclusive seq of the cut, or undefined when no turn has ended
 */
export function forkBoundary(events) {
  const lastEnd = events.findLast((event) => event.type === "turn/end");
  if (lastEnd === undefined) return undefined;
  let boundary = lastEnd.seq;
  for (const next of events.slice(boundary + 1)) {
    if (next.type === "turn/start" || (next.type === "user/message" && next.surfaceOp === "append") || next.type === "agent/inbox/spliced") break;
    boundary = next.seq;
  }
  return boundary;
}

/** Sent when the saved session is not in the runtime's session store. */
export const MISSING_TEXT = "it does not exist.";

/** Sent when the saved session's log has no `turn/end`: a branch starts at a completed turn. */
export const NO_TURN_TEXT = "it has no completed turn to branch from.";

/**
 * The branch's record of where it came from, as the next event of its log.
 * @param {{ seq: number }[]} seed  the fork seed, ending with its marker
 * @param {string} from  the saved session
 * @param {number} endSeq  the length of the copied prefix
 * @param {number} time
 */
export function forkRecord(seed, from, endSeq, time) {
  return { type: FORK_RECORD, seq: seed.length, time, data: { from, endSeq }, ignorable: true };
}

/** An error the host reads by its code. */
const failure = (message, code) => Object.assign(new Error(message), { code });

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 */
export function apply(ctx) {
  const off = ctx.littlewhale.handle("fork", async ({ session: source, cwd } = {}) => {
    if (typeof source !== "string" || !source || typeof cwd !== "string" || !cwd) throw failure("fork needs { session, cwd }.", "INVALID_REQUEST");
    const persistence = ctx.get("sessionPersistence");
    const store = ctx.get("sessions");
    if (!persistence || !store) throw failure(NO_STORE_TEXT, "UNAVAILABLE");
    let events;
    try {
      // A read takes no lock: a session another node holds is read as far as its log is written.
      const handle = await persistence.open(source, "read");
      try {
        events = (await handle.read()).events;
      } finally {
        await handle.close();
      }
    } catch (error) {
      if (error?.name === "SessionPersistenceNotFoundError") throw failure(MISSING_TEXT, "SESSION_UNAVAILABLE");
      throw failure(`it cannot be read: ${error?.message ?? error}`, "SESSION_UNAVAILABLE");
    }
    const boundary = forkBoundary(events);
    if (boundary === undefined || events[boundary]?.seq !== boundary) throw failure(NO_TURN_TEXT, "SESSION_UNAVAILABLE");
    const { buildForkSeed } = await importDsh("core/session/lib/index.js");
    const id = `session-${randomUUID().replaceAll("-", "")}`;
    // The seed ends with the fork's marker (`session/end-seed`); the cut is at a completed turn, so nothing is left open
    // to close. The branch's own log starts with the record of where it came from. Preparing the session checks every
    // event of it; the session is never entered in the store.
    const seed = buildForkSeed(events, boundary);
    seed.push(forkRecord(seed, source, boundary + 1, Date.now()));
    const prepared = store.prepare(id, { seed, inheritedEventCount: boundary + 1, meta: { cwd, isSeeded: true } });
    const handle = await persistence.create(prepared.header, { inheritedEventCount: prepared.inheritedEventCount });
    try {
      await handle.append(prepared.snapshotEvents());
    } finally {
      await handle.close();
    }
    return { session: id, from: source, inherited: boundary + 1 };
  });
  ctx.effect(() => off, "littlewhale-fork.handler");
}
