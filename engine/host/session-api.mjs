// The engine's calls on the sessions it keeps (api.md, "Sessions"): list a folder's sessions, read one, remove one
// with its subagents' sessions, sweep the idle ones, and import another tool's transcript as a session. It reads the
// logs through host/sessions.mjs and decides with the session-store feature's rules; a session held by an open node
// of this engine, or in the tree of one, is never removed. Importing opens a short-lived node whose runtime writes
// the session (the feature's plugin), and closes it.
import { realpath } from "node:fs/promises";
import { isAbsolute, resolve } from "node:path";
import { presetId } from "../compile/baseline.mjs";
import { leadOf } from "../definition/check.mjs";
import { EngineError } from "../errors.mjs";
import { describeSession, expiredRoots, treeOf } from "../features/session-store/rules.mjs";
import { parseTranscript, TranscriptError, transcriptEvents } from "../features/session-store/transcript.mjs";
import { newSessionId } from "./node.mjs";

/** The feature whose options this module reads. */
const FEATURE = "session-store";

/** A folder as the runtime records it: its real path when it exists. */
async function realFolder(folder) {
  const path = resolve(folder);
  return realpath(path).catch(() => path);
}

/**
 * The session calls of one engine.
 * @param {object} input
 * @param {ReturnType<import("./sessions.mjs").createSessionStore>} input.store
 * @param {() => Set<string>} input.openSessions  the lead sessions of the engine's open nodes
 * @param {(definition: unknown) => { ok: boolean, problems: object[], definition: object | null }} input.check
 * @param {(featureId: string) => boolean} input.mounted  whether the engine mounts a feature
 * @param {(request: object) => Promise<object>} input.open  `engine.open`
 * @param {(level: string, message: string, detail?: unknown) => void} [input.log]
 */
export function sessionApi({ store, openSessions, check, mounted, open, log = () => {} }) {
  /** Every session with its row for the rules: id, parent, last change. */
  async function rows() {
    return (await store.all()).map((entry) => ({ entry, id: entry.header.id, parent: entry.header.parentSession ?? null, updated: entry.updatedAt }));
  }

  /** The sessions an open node holds: its lead's and every session below it. */
  const held = (all) => {
    const busy = new Set();
    for (const id of openSessions()) for (const member of treeOf(id, all)) busy.add(member);
    return busy;
  };

  /** What a client is told of one session. */
  const summary = (row, busy) => ({ ...describeSession(row.entry.header, row.entry.events), updatedAt: row.updated, open: busy.has(row.id) });

  /** The rows of a folder's sessions: those whose folder it is, and their subagents'. */
  const inFolder = (all, folder) => all.filter((row) => row.entry.header.cwd === folder);

  /** Remove the trees of some sessions; their ids, the removed ones first by tree. */
  async function removeTrees(roots, all) {
    const removed = [];
    for (const id of roots) for (const member of treeOf(id, all)) if (!removed.includes(member)) removed.push(member);
    await store.remove(all.filter((row) => removed.includes(row.id)).map((row) => row.entry.dir));
    return removed;
  }

  /**
   * Delete the sessions idle past a number of days, with their trees.
   * @param {{ olderThanDays: number, folder?: string, keep?: string, now?: number }} options
   * @returns {Promise<{ removed: string[], kept: string[] }>}  `kept`: idle sessions an open node holds
   */
  async function sweep({ olderThanDays, folder, keep, now = Date.now() } = {}) {
    if (typeof olderThanDays !== "number" || !Number.isFinite(olderThanDays) || olderThanDays <= 0) {
      throw new EngineError("INVALID_REQUEST", `olderThanDays must be a number of days above 0; it is ${JSON.stringify(olderThanDays)}.`);
    }
    if (folder !== undefined && (typeof folder !== "string" || !isAbsolute(folder))) throw new EngineError("INVALID_REQUEST", "folder must be an absolute path.");
    const all = await rows();
    const busy = held(all);
    if (keep) for (const member of treeOf(keep, all)) busy.add(member);
    // A subagent's session has its parent's folder, so a folder's sessions hold their whole trees.
    const scope = folder === undefined ? all : inFolder(all, folder);
    const { expired, roots, skipped } = expiredRoots(scope, { maxAgeDays: olderThanDays, busy, now });
    const removed = await removeTrees(roots.filter((id) => expired.has(id)), all);
    if (removed.length) log("info", `Removed ${removed.length} session${removed.length > 1 ? "s" : ""} idle for more than ${olderThanDays} days.`, { removed });
    return { removed, kept: skipped };
  }

  return {
    sweep: async (options = {}) => sweep({ ...options, folder: options.folder === undefined ? undefined : await realFolder(options.folder) }),

    /**
     * The session-store feature's retention for a node about to open: the folder's sessions idle past
     * `retentionDays` go, except the one it continues.
     * @param {{ definition: object, folder: string, keep?: string }} input  `folder`: the environment's real path
     */
    async retain({ definition, folder, keep }) {
      if (!mounted(FEATURE)) return null;
      const days = definition.options?.[FEATURE]?.retentionDays;
      if (typeof days !== "number") return null;
      return sweep({ olderThanDays: days, folder, keep });
    },

    /**
     * The sessions kept in the engine's home, newest first: every one, or those of a folder.
     * @param {{ folder?: string }} [options]
     */
    async list({ folder } = {}) {
      if (folder !== undefined && (typeof folder !== "string" || !isAbsolute(folder))) throw new EngineError("INVALID_REQUEST", "folder must be an absolute path.");
      const all = await rows();
      const busy = held(all);
      const chosen = folder === undefined ? all : inFolder(all, await realFolder(folder));
      return chosen.map((row) => summary(row, busy)).sort((a, b) => b.updatedAt - a.updatedAt);
    },

    /**
     * One session: what `list` tells of it, its subagents' sessions, and its log's events.
     * @param {string} id
     */
    async read(id) {
      const all = await rows();
      const row = all.find((item) => item.id === id);
      if (!row) throw new EngineError("SESSION_UNAVAILABLE", `There is no session ${JSON.stringify(id)} in this engine's home.`);
      return { ...summary(row, held(all)), children: all.filter((item) => item.parent === id).map((item) => item.id), events: row.entry.events };
    },

    /**
     * Delete a session and its subagents' sessions.
     * @param {string} id
     * @returns {Promise<{ removed: string[] }>}
     */
    async remove(id) {
      const all = await rows();
      if (!all.some((row) => row.id === id)) throw new EngineError("SESSION_UNAVAILABLE", `There is no session ${JSON.stringify(id)} in this engine's home.`);
      if (held(all).has(id)) throw new EngineError("SESSION_UNAVAILABLE", `The session ${id} is open in a node of this engine. Close the node first.`);
      return { removed: await removeTrees([id], all) };
    },

    /**
     * Import a Claude Code or Codex transcript as a new session of a definition's lead, which `engine.open({ session })`
     * continues.
     * @param {{ definition: object, environment: { folder: string }, transcript: string, secrets?: object }} request
     * @returns {Promise<{ session: string, format: string, messages: number, dropped: string[] }>}
     */
    async importTranscript(request = {}) {
      const checked = check(request.definition);
      if (!checked.ok) {
        throw new EngineError("DEFINITION_INVALID", `The definition has ${checked.problems.length} problem${checked.problems.length > 1 ? "s" : ""}: ${checked.problems.map((problem) => problem.message).join(" ")}`, { problems: checked.problems });
      }
      if (!mounted(FEATURE) || !checked.definition.options?.[FEATURE]?.transcriptImport) {
        throw new EngineError("INVALID_REQUEST", "This harness does not import transcripts. Turn on the session-store feature's transcriptImport option.");
      }
      if (typeof request.transcript !== "string") throw new EngineError("INVALID_REQUEST", "transcript must be the text of a Claude Code or Codex JSONL transcript.");
      let parsed;
      let made;
      try {
        parsed = parseTranscript(request.transcript);
        made = transcriptEvents(parsed, { preset: presetId(leadOf(checked.definition).id) });
      } catch (error) {
        if (error instanceof TranscriptError) throw new EngineError("INVALID_REQUEST", `The transcript cannot be imported: ${error.message}`);
        throw error;
      }
      const node = await open({ definition: request.definition, environment: request.environment, secrets: request.secrets });
      const session = newSessionId();
      try {
        await node.command("session-import", { session, folder: await realFolder(request.environment.folder), events: made.events });
      } finally {
        await node.close();
      }
      return { session, format: parsed.format, messages: made.messages, dropped: made.dropped };
    },
  };
}
