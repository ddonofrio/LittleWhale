// The session-store feature's rules, as plain functions: which sessions a retention sweep deletes, and what a
// client is told of a session from its log. Nothing here reads a file. `expiredRoots` is ported from Kilo Code
// (`src/kilocode/session/retention.ts`, commit 7c44bcc, MIT).
import { foldCosts } from "../cost-accounting/rules.mjs";

/**
 * The record a branch's log holds right after its inherited prefix (runtime/fork.mjs): `{ from, endSeq }`, the session
 * it was branched from and the length of the prefix it copied.
 */
export const FORK_RECORD = "plugin:littlewhale/fork";

/** A day, in milliseconds. Kilo Code's `DAY_MS`. */
export const DAY_MS = 86_400_000;

/**
 * Which sessions a sweep deletes, Kilo Code's `expiredRoots`: a session whose tree has been idle longer than the
 * retention, where a session is as fresh as its freshest descendant and a child as fresh as its top session; a tree
 * with a busy session is kept whole. `roots` are the topmost expired sessions, whose removal takes their descendants.
 * @param {{ id: string, parent?: string | null, updated: number }[]} rows
 * @param {{ maxAgeDays: number, busy: ReadonlySet<string>, now: number }} input
 * @returns {{ expired: Set<string>, roots: string[], skipped: string[] }}
 */
export function expiredRoots(rows, { maxAgeDays, busy, now }) {
  const kids = new Map();
  for (const row of rows) {
    if (!row.parent) continue;
    const list = kids.get(row.parent) ?? [];
    list.push(row);
    kids.set(row.parent, list);
  }
  const effective = new Map();
  const touch = (row) => {
    const seen = effective.get(row.id);
    if (seen) return seen;
    effective.set(row.id, { updated: Number.NaN, busy: true }); // cycle guard, overwritten below
    let latest = row.updated;
    let isBusy = busy.has(row.id);
    for (const kid of kids.get(row.id) ?? []) {
      const child = touch(kid);
      if (Number.isFinite(child.updated) && child.updated > latest) latest = child.updated;
      if (child.busy) isBusy = true;
    }
    const next = { updated: latest, busy: isBusy };
    effective.set(row.id, next);
    return next;
  };
  // A subagent's session stops changing when it finishes, so a child is judged by its top session.
  const byId = new Map(rows.map((row) => [row.id, row]));
  const top = (row) => {
    const seen = new Set();
    let current = row;
    while (current.parent && !seen.has(current.id)) {
      seen.add(current.id);
      const next = byId.get(current.parent);
      if (!next) break;
      current = next;
    }
    return current;
  };
  const expired = new Set();
  const skipped = [];
  for (const row of rows) {
    const state = touch(top(row));
    if (now - state.updated < maxAgeDays * DAY_MS) continue;
    if (state.busy) {
      skipped.push(row.id);
      continue;
    }
    expired.add(row.id);
  }
  const roots = [];
  for (const row of rows) {
    if (!expired.has(row.id)) continue;
    const seen = new Set();
    let current = row;
    let cascaded = false;
    while (current?.parent && !seen.has(current.id)) {
      seen.add(current.id);
      if (expired.has(current.parent)) {
        cascaded = true;
        break;
      }
      current = byId.get(current.parent);
    }
    if (!cascaded) roots.push(row.id);
  }
  return { expired, roots, skipped };
}

/**
 * The ids of a session and every session below it, from the sessions' parents.
 * @param {string} id
 * @param {{ id: string, parent?: string | null }[]} rows
 * @returns {string[]}  the session first, then its descendants
 */
export function treeOf(id, rows) {
  const out = [id];
  for (let index = 0; index < out.length; index += 1) {
    for (const row of rows) if (row.parent === out[index] && !out.includes(row.id)) out.push(row.id);
  }
  return out;
}

/**
 * Where a session's own events start: after the last `session/end-seed` marker of an inherited prefix (a branch's,
 * whether made by `engine.open` with `fork` or by a revert), or at the start. A restored log's marker is not inherited.
 * @param {{ type: string, data?: any }[]} events
 * @returns {number}  an index into `events`
 */
export function ownStart(events) {
  const index = events.findLastIndex((event) => event.type === "session/end-seed" && event.data?.inherited === true);
  return index + 1;
}

/**
 * What a client is told of a session from its header and its log: its title (the latest `session/title`), how many
 * turns it ran, its cost (the cost-accounting feature's records, its own and its children's carried into it), null
 * when it has none, and the session it was branched from (the fork record), null when it is no branch. The turns and
 * the cost are the session's own: a branch's inherited prefix is not counted.
 * @param {{ id: string, cwd?: string, parentSession?: string, origin?: string, createdAt: number, agentPreset?: string }} header
 * @param {{ type: string, data: any }[]} events
 * @returns {{ id: string, folder: string | null, parent: string | null, subagent: boolean, createdAt: number, title: string | null, turns: number, cost: object | null, forkedFrom: string | null }}
 */
export function describeSession(header, events) {
  let title = null;
  let turns = 0;
  let records = false;
  let priced = false;
  let forkedFrom = null;
  const start = ownStart(events);
  for (const [index, event] of events.entries()) {
    if (event.type === "session/title" && typeof event.data?.title === "string") title = event.data.title;
    else if (index < start) continue;
    else if (event.type === FORK_RECORD && typeof event.data?.from === "string") forkedFrom = event.data.from;
    else if (event.type === "turn/start") turns += 1;
    else if (event.type === "plugin:littlewhale/cost-accounting") {
      records = true;
      if (event.data?.kind === "request" ? event.data.cost !== null : event.data?.added?.cost !== null) priced = true;
    }
  }
  const cost = records ? foldCosts(events.slice(start), priced) : null;
  return {
    id: header.id,
    folder: header.cwd ?? null,
    parent: header.parentSession ?? null,
    subagent: header.origin === "subagent",
    createdAt: header.createdAt,
    title,
    turns,
    cost: cost ? { ...cost.total, own: cost.own, all: cost.all } : null,
    forkedFrom,
  };
}
