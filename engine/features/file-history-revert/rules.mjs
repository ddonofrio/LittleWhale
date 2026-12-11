// The file-history-revert feature's rules, as plain functions of values: which files history follows, what changed
// between the known state of the environment and a new snapshot of it, which records belong to a session (and to
// the sessions it branched from), what a turn changed, how a revert puts files back and when it must leave one alone,
// and where a branch's conversation is cut. The state, the records, and the texts the client reads are defined here;
// store.mjs reads and writes files, plugin.mjs follows the agents.
//
// Ported from Unsloth Studio (AGPL-3.0, commit 2453070), studio/backend/core/inference/file_history.py: the known
// state and its sync (`_sync`), external and ambiguous checkpoints (`begin`, `end`), and the rewind plan with its
// conflict rule and report (`rewind`, `_rewind_folder`, `RewindReport`).

/**
 * What history knows of one file: how it was when last seen (its key) and its content (a blob), or `untracked`
 * when it was larger than the size limit or could not be read.
 * @typedef {{ key: string, kind: "blob" | "untracked", blob: string | null, mode: number | null }} Entry
 */

/**
 * One side of a recorded change: the file's content, or that it did not exist.
 * @typedef {{ kind: "blob" | "untracked" | "absent", blob: string | null, mode: number | null }} Side
 */

/**
 * One record of history: what a tool call, a step, a turn, a revert, or something outside the agents changed.
 * @typedef {object} HistoryRecord
 * @property {number} id  increasing in the order the records were made
 * @property {string} at  ISO time
 * @property {"call" | "step" | "turn" | "external" | "revert"} kind
 * @property {string | null} chat  the root session the change belongs to; null for an external one
 * @property {number | null} turn  the root session's turn; null for external and revert records
 * @property {string | null} session  the session of the agent that made it (a subagent's own)
 * @property {string | null} agent  the agent id of the definition
 * @property {string | null} [tool]
 * @property {string | null} [call]
 * @property {number | null} [step]
 * @property {boolean} ambiguous  made while another call wrote too: never undone unless forced
 * @property {string | null} [revert]  a revert record's id, which an undo names
 * @property {{ path: string, before: Side, after: Side }[]} files
 */

/** Folders of the environment history never follows: the engine's own files (tool-result-limits' saved outputs) and git's. */
export const SKIPPED_PREFIXES = [".littlewhale/", ".git/"];

/** Folders a walk of the environment does not enter: dependency and bytecode trees, as Unsloth Studio's walk skips them. */
export const SKIPPED_FOLDERS = new Set(["node_modules", "__pycache__"]);

/** Files and folders a walk visits at most; past them the walk is incomplete and known files are read one by one (Unsloth Studio's `_MAX_HISTORY_FILES`, `_MAX_HISTORY_DIRS`). */
export const MAX_WALK_FILES = 20_000;
export const MAX_WALK_FOLDERS = 20_000;

/** Longest a git listing of the environment may take, in milliseconds (DeepSeek Harness's workspace-changes git time-out, 30 s). */
export const GIT_TIMEOUT_MS = 30_000;

/** Sent to the client when a revert is asked for while something works (Unsloth Studio's `RewindBusy`). */
export const BUSY_TEXT = "Files cannot be reverted while an agent works or a tool call is running. Wait until the node is idle, then revert again.";

/** Sent to the client when the harness does not let it revert. */
export const REVERT_OFF_TEXT = "This harness does not revert files (file-history-revert's revert option is off). Its changes can be listed and diffed, not undone.";

/**
 * Sent to the client when a turn to revert to does not exist.
 * @param {string} session
 * @param {unknown} turn
 * @returns {string}
 */
export function unknownTurnText(session, turn) {
  return `The session ${session} has no turn ${JSON.stringify(turn)} to revert to. Give the number of one of its turns, from 1.`;
}

/**
 * Sent to the client when a revert to undo is not known.
 * @param {unknown} id
 * @returns {string}
 */
export function unknownRevertText(id) {
  return `No revert ${JSON.stringify(id)} is recorded for this environment. Give the id a revert returned.`;
}

/** A side for a file that did not exist. */
export const ABSENT = Object.freeze({ kind: "absent", blob: null, mode: null });

/**
 * Whether history follows a path of the environment.
 * @param {string} rel  relative, with forward slashes
 * @returns {boolean}
 */
export function tracked(rel) {
  return Boolean(rel) && !rel.startsWith("../") && !SKIPPED_PREFIXES.some((prefix) => rel === prefix.slice(0, -1) || rel.startsWith(prefix));
}

/**
 * Whether a walk enters a folder, by its name.
 * @param {string} name
 * @returns {boolean}
 */
export function walksInto(name) {
  return !name.startsWith(".") && !SKIPPED_FOLDERS.has(name);
}

/**
 * A recorded side of an entry, or absent.
 * @param {Entry | undefined | null} entry
 * @returns {Side}
 */
export function sideOf(entry) {
  return entry ? { kind: entry.kind, blob: entry.blob, mode: entry.mode } : ABSENT;
}

/**
 * Whether two sides hold the same thing.
 * @param {Side} a
 * @param {Side} b
 * @returns {boolean}
 */
export function sameSide(a, b) {
  return a.kind === b.kind && (a.blob ?? null) === (b.blob ?? null);
}

/**
 * Which files of a snapshot must be read again, and which known files are gone. With `paths`, only those names are
 * looked at; otherwise every name of the snapshot is, and when the snapshot is complete a known name missing from it
 * is gone.
 * @param {Record<string, Entry>} state
 * @param {Record<string, string>} snapshot  path → key
 * @param {{ paths?: string[], complete?: boolean }} [options]
 * @returns {{ read: string[], gone: string[] }}
 */
export function snapshotChanges(state, snapshot, { paths, complete = true } = {}) {
  const names = paths ?? Object.keys(snapshot);
  const read = names.filter((rel) => Object.hasOwn(snapshot, rel) && state[rel]?.key !== snapshot[rel]);
  const candidates = paths ?? (complete ? Object.keys(state) : []);
  const gone = candidates.filter((rel) => Object.hasOwn(state, rel) && !Object.hasOwn(snapshot, rel));
  return { read, gone };
}

/**
 * The known state after reading files again: the changes, and the new state. A file read again with the content it
 * had is no change; only its key is updated.
 * @param {Record<string, Entry>} state
 * @param {Record<string, Entry>} read  path → the entry just read
 * @param {string[]} gone
 * @returns {{ state: Record<string, Entry>, changes: { path: string, before: Side, after: Side }[] }}
 */
export function settle(state, read, gone) {
  const next = { ...state };
  const changes = [];
  for (const [rel, entry] of Object.entries(read)) {
    const old = state[rel];
    next[rel] = entry;
    if (old && old.kind === "blob" && entry.kind === "blob" && old.blob === entry.blob) continue;
    changes.push({ path: rel, before: sideOf(old), after: sideOf(entry) });
  }
  for (const rel of gone) {
    if (!Object.hasOwn(state, rel)) continue;
    delete next[rel];
    changes.push({ path: rel, before: sideOf(state[rel]), after: ABSENT });
  }
  changes.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return { state: next, changes };
}

/**
 * The sessions whose records a session sees, with the first turn of each it does not: itself whole, and each session
 * it branched from up to the turn it branched before.
 * @param {Record<string, { parent: string, before: number }>} branches  branch session → where it came from
 * @param {string} session
 * @returns {{ chat: string, before: number }[]}  `before` is Infinity for the session itself
 */
export function lineage(branches, session) {
  const chain = [{ chat: session, before: Infinity }];
  let limit = Infinity;
  let current = session;
  const seen = new Set([session]);
  while (Object.hasOwn(branches, current)) {
    const { parent, before } = branches[current];
    if (seen.has(parent)) break;
    seen.add(parent);
    limit = Math.min(limit, before);
    chain.push({ chat: parent, before: limit });
    current = parent;
  }
  return chain;
}

/**
 * The records of a session: its own, its own reverts, and those of the turns it inherited from the sessions it
 * branched from, in the order they were made.
 * @param {HistoryRecord[]} records
 * @param {Record<string, { parent: string, before: number }>} branches
 * @param {string} session
 * @returns {HistoryRecord[]}
 */
export function recordsOf(records, branches, session) {
  const limits = new Map(lineage(branches, session).map((entry) => [entry.chat, entry.before]));
  return records.filter((record) => {
    if (!limits.has(record.chat)) return false;
    if (record.kind === "revert") return record.chat === session;
    return Number.isInteger(record.turn) && record.turn < limits.get(record.chat);
  });
}

/**
 * The status of a file a change took from one side to another.
 * @param {Side} before
 * @param {Side} after
 * @returns {"added" | "deleted" | "modified" | "untracked"}
 */
export function statusOf(before, after) {
  if (before.kind === "untracked" || after.kind === "untracked") return "untracked";
  if (before.kind === "absent") return "added";
  if (after.kind === "absent") return "deleted";
  return "modified";
}

/**
 * What each turn changed, from its records: each file with its side before the turn's first change and after its
 * last, the agents that changed it, and only files whose content differs at the end.
 * @param {HistoryRecord[]} records  in order
 * @returns {{ turn: number, files: { path: string, before: Side, after: Side, status: string, agents: string[] }[] }[]}
 */
export function turnsOf(records) {
  const turns = new Map();
  for (const record of records) {
    if (!Number.isInteger(record.turn)) continue;
    let files = turns.get(record.turn);
    if (!files) turns.set(record.turn, (files = new Map()));
    for (const change of record.files) {
      const file = files.get(change.path);
      if (file) {
        file.after = change.after;
        if (record.agent && !file.agents.includes(record.agent)) file.agents.push(record.agent);
      } else {
        files.set(change.path, { path: change.path, before: change.before, after: change.after, agents: record.agent ? [record.agent] : [] });
      }
    }
  }
  return [...turns.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([turn, files]) => ({
      turn,
      files: [...files.values()]
        .filter((file) => !(sameSide(file.before, file.after) && file.before.kind !== "untracked"))
        .sort((a, b) => (a.path < b.path ? -1 : 1))
        .map((file) => ({ ...file, status: statusOf(file.before, file.after) })),
    }))
    .filter((turn) => turn.files.length);
}

/**
 * What a revert puts back: for each file the records changed, its side before the first of them, and the files
 * changed while another call wrote too.
 * @param {HistoryRecord[]} records  the records to undo, in order
 * @returns {{ target: Map<string, Side>, shared: Set<string> }}
 */
export function revertTarget(records) {
  const target = new Map();
  const shared = new Set();
  for (const record of records) {
    for (const change of record.files) {
      if (!target.has(change.path)) target.set(change.path, change.before);
      if (record.ambiguous) shared.add(change.path);
    }
  }
  return { target, shared };
}

/**
 * Each file's side after the last record that changed it.
 * @param {HistoryRecord[]} records  in order
 * @returns {Map<string, Side>}
 */
export function lastAfter(records) {
  const last = new Map();
  for (const record of records) for (const change of record.files) last.set(change.path, change.after);
  return last;
}

/**
 * What a revert does to each file, as Unsloth Studio's rewind decides: a file whose before or current content is
 * untracked cannot be put back; a file already as it was is left; a file that changed since the session's last
 * record of it (by the user, or another session), or that another call wrote at the same time, is a conflict and
 * left alone unless forced; otherwise it is restored, recreated, or deleted.
 * @param {{ target: Map<string, Side>, shared: Set<string>, current: Record<string, Entry>, last: Map<string, Side>, force?: boolean }} input
 * @returns {{ path: string, action: "restore" | "recreate" | "delete" | "conflict" | "untracked", side: Side }[]}
 */
export function planRevert({ target, shared, current, last, force = false }) {
  const plan = [];
  for (const path of [...target.keys()].sort()) {
    const side = target.get(path);
    const now = sideOf(current[path]);
    if (side.kind === "untracked" || now.kind === "untracked") {
      plan.push({ path, action: "untracked", side });
      continue;
    }
    if (sameSide(now, side)) continue;
    const expected = last.get(path) ?? ABSENT;
    if ((!sameSide(now, expected) || shared.has(path)) && !force) {
      plan.push({ path, action: "conflict", side });
      continue;
    }
    plan.push({ path, action: side.kind === "absent" ? "delete" : now.kind === "absent" ? "recreate" : "restore", side });
  }
  return plan;
}

/**
 * A revert's report, from its plan and the files that could not be written: Unsloth Studio's `RewindReport`.
 * @param {{ path: string, action: string }[]} plan
 * @param {{ path: string, error: string }[]} errors
 * @returns {{ restored: string[], recreated: string[], deleted: string[], conflicts: string[], untracked: string[], errors: string[] }}
 */
export function reportOf(plan, errors = []) {
  const failed = new Set(errors.map((error) => error.path));
  const of = (action) => plan.filter((step) => step.action === action && !failed.has(step.path)).map((step) => step.path);
  return {
    restored: of("restore"),
    recreated: of("recreate"),
    deleted: of("delete"),
    conflicts: of("conflict"),
    untracked: of("untracked"),
    errors: errors.map((error) => `${error.path}: ${error.error}`),
  };
}

/**
 * Where a branch's conversation ends, to continue before a turn: the sequence number of the last `turn/end` before
 * that turn's `turn/start`, so the seed holds only whole turns. undefined when the turn is the first, and the
 * branch starts empty.
 * @param {{ type: string, seq: number, data?: { turn?: number } }[]} events  a session's log from its start
 * @param {number} turn
 * @returns {{ found: boolean, boundary: number | undefined }}
 */
export function seedBoundary(events, turn) {
  const start = events.find((event) => event.type === "turn/start" && event.data?.turn === turn);
  if (!start) return { found: false, boundary: undefined };
  const end = events.findLast((event) => event.type === "turn/end" && event.seq < start.seq);
  return { found: true, boundary: end?.seq };
}
