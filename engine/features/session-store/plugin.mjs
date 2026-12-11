// The session-store feature's Cordis plugin, at the root, mounted when transcripts may be imported. It answers the
// host's command `session-import` with the id, folder, and events transcript.mjs made of a transcript: it builds the
// log (each event with its sequence number, closed by a `session/end-seed` marker as a restored log is), has DeepSeek
// Harness's session store check it by preparing a detached session from it, and stores it through the session
// persistence, as the agent loop stores a new session. The session is never live here, so a node can continue it at
// once with `engine.open({ session })`.

/** Cordis plugin name. */
export const name = "littlewhale-session-store";

/** The bridge (the command), the session store, and its persistence. */
export const inject = ["littlewhale", "sessions", "sessionPersistence"];

/**
 * The log of an imported session: the events in order, each with its sequence number and time, then the marker that
 * closes a restored history.
 * @param {[string, object, object?][]} events  `[type, data, envelope]`, as transcript.mjs makes them
 * @param {number} time
 * @returns {{ type: string, seq: number, time: number, data: object }[]}
 */
export function importedLog(events, time) {
  return [...events, ["session/end-seed", {}]].map(([type, data, envelope], seq) => ({ type, seq, time, data, ...(envelope ?? {}) }));
}

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 */
export function apply(ctx) {
  ctx.littlewhale.command("session-import", async ({ session: id, folder, events } = {}) => {
    if (typeof id !== "string" || !id || typeof folder !== "string" || !Array.isArray(events)) throw new Error("session-import needs { session, folder, events }.");
    const log = importedLog(events, Date.now());
    // Preparing a session checks every event of its log; it is never entered in the store.
    const session = ctx.sessions.prepare(id, { seed: log, meta: { cwd: folder } });
    const handle = await ctx.sessionPersistence.create(session.header, { inheritedEventCount: session.inheritedEventCount });
    try {
      await handle.append(log);
    } finally {
      await handle.close();
    }
    return { session: id, events: log.length };
  });
}
