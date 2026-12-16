// The pump of Kanban boards: what launches a board's teams, as many calls at once as the board's setting says
// (`settings.concurrency`). It listens to the boards' events (boards-api.mjs `on`) and to their runs' changes
// (runs-api.mjs `onChange`). For a board that is not paused and has a directory, while it has a free slot, it takes
// the rules' queue (board.js `workFor`) in its order and launches the first item whose place it can make ready
// (board-workspaces.mjs: the directory, a branch, a worktree, the merger's folder, the folder a creator's review reads
// the work in). Two calls at once never share a team, a ticket, or a place (a folder): the rules leave out an item
// whose team or ticket has a run, and the pump an item whose place a call works in. It passes over, and names in its
// status, an item whose place cannot be made (git refused it, or the board's setup command failed in its work
// folder, which it runs once in each work folder before a call works there, outside the board's queue, holding the
// call's slot); it takes the ticket in the team's name, and launches the team's workflow with the message
// board-messages.mjs composes, resumed on the actor's saved context when the ticket has one (`launchInputs`, exported
// so that a caller that wakes a team outside the pump sends what the pump would). When a run ends it
// records the call, saves the team's context on every ticket the call created and every one it handed over (the
// attention snapshot: whenever a ticket comes back to a team that created it or handed it over, the team is called on
// that context), undoes what a call that may not commit left in its work folder, closes a folder made for that call
// alone, and counts an attempt when the team gave no verdict; a run that failed for a while (an error answer, a pause
// after errors) is a temporary failure of its team: the team's items wait, while the other teams go on, for a time
// that doubles from a minute to fifteen, for as long as it takes, and it counts no attempt. It also does the merges a
// board owes, derived from its state at every look (a fast-forward, or the merge ticket), and closes the worktree of
// a ticket that is merged or cancelled, saying on the ticket what that discarded: the board never commits what a
// team left uncommitted.
//
// It decides nothing a rule decides, and adds no order or limit of its own to the queue: every change to a board goes
// through `boards.act`, each act of a run's carries the run, and git runs here, never inside the server's
// `serialize`. What it must remember across a restart and the rules do not keep (the calls in progress, the wait,
// the directory made ready) is in `<home>/boards/<board>/pump.json`; everything else it derives from the board's
// stored state and runs, so a new pump on the same home picks every board up where it was.
import { AsyncLocalStorage } from "node:async_hooks";
import { readFile, readdir, stat } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { messageFor } from "./board-messages.mjs";
import { CLOSED, LIMITS, roleOf, workFor } from "./public/board.js";
import { isActive, openInteractions } from "./public/run.js";

/**
 * How long the pump waits after a temporary failure before it tries again: `first` after the first, doubled after
 * each next one, never more than `most` (the user's "perhaps every minute ... we can tune this with time").
 * `keys`: the most calls it remembers to leave out of the queue's runs or to start fresh. `blocked`: how long it
 * waits, always the same, before it tries again when no item's place could be made and nothing changed meanwhile.
 */
export const PUMP_LIMITS = { first: 60_000, most: 15 * 60_000, keys: 200, deleting: 60_000, blocked: 30_000 };
/** The ticket types that have work of their own: a branch cut from their parent's, and a linked worktree. */
export const WORK_TYPES = ["development", "issue", "qa", "design", "security", "docs"];
/** The types whose takers check and may not commit: a peer review, a design check, a security check. */
const CHECKS = ["review", "design", "security"];
/** Whether a call may commit in its work folder: a take of a ticket whose taker does not only check. */
export const mayCommit = (item, ticket) => item.kind === "take" && !CHECKS.includes(ticket?.type);
/** What a folder holds uncommitted when nothing is, or for a run that is not to be asked. */
const NOTHING = Object.freeze({ files: [], count: 0, halfway: [] });

/** Sentences of the board's status. */
export const PUMP_TEXT = {
  noFolder: "The board has no directory to work in. Choose one in its settings.",
  notAbsolute: (folder) => `The board's directory, ${JSON.stringify(folder)}, is not an absolute path, so the board does not work there. Choose a folder in its settings.`,
  launchRefused: (actor, error) => `${actor}'s workflow could not be launched: ${error} The board is paused; resume it once that is put right.`,
  noWorkflow: (actor) => `${actor} has no workflow to run. Choose one in the board's settings; the board is paused until then.`,
  place: (error) => `the board could not make the place a call works in: ${error}`,
  setupFailed: (folder, error) => `the board could not set up the work folder ${folder}: ${error}`,
  errorAnswer: (text) => `the team's last answer was an error: ${String(text ?? "").replace(/\s+/g, " ").trim().slice(0, 300) || "(no text)"}`,
  pausedAfterErrors: "the team's run paused after three answers in a row that were errors",
  waitedForPerson: (reason) => `the team's run waited for a person (${reason}), and nobody answers a board's run`,
  running: (board) => `The board ${board} has a run in progress: stop it, or wait for it to end, before deleting the board.`,
  failed: (error) => `the board could not prepare its next call: ${String(error?.message ?? error ?? "").replace(/\s+/g, " ").trim().slice(0, 300) || "(no reason given)"}`,
  mergeHeld: (reason) => `The board could not merge this ticket's branch yet: ${reason}`,
  mergeHeldStatus: (ticket, reason) => `${ticket} waits to be merged: ${reason}`,
  stopFailed: (error) => `the board could not stop a run that waits for a person: ${String(error ?? "").replace(/\s+/g, " ").trim().slice(0, 300) || "(no reason given)"}`,
  discarded: (folder, { files, count }) => discardedNote(folder, files, count),
  notClean: (folder, run) => `the board leaves ${folder} as the call ${run} left it: the folder was not clean when the call began, so what the call changed cannot be told apart.`,
};

/** The longest a path is named in a note of what was discarded; a longer one is cut, its start kept. */
const NOTE_PATH = 200;

/**
 * The system note of what a close discarded: the folder, the count, the paths named (each cut to `NOTE_PATH`), and as
 * many of them as fit a ticket's note (board.js `LIMITS.note`), the others counted, so that the rules never refuse it.
 */
function discardedNote(folder, files, count) {
  const head = `The board closed ${folder} and discarded what was left there uncommitted (${count} ${count === 1 ? "path" : "paths"}): `;
  const tail = ". Nothing of it was committed.";
  const named = files.map((path) => (path.length > NOTE_PATH ? `${path.slice(0, NOTE_PATH - 1)}\u2026` : path));
  const sentence = (shown) => `${head}${named.slice(0, shown).join(", ")}${count > shown ? `${shown ? ", and " : ""}${count - shown} more` : ""}${tail}`;
  let shown = named.length;
  while (shown > 0 && sentence(shown).length > LIMITS.note) shown -= 1;
  return sentence(shown).slice(0, LIMITS.note);
}

/** Thrown inside a board's task when the pump was stopped or reset meanwhile: what the task would still do is dropped. */
class Dropped extends Error {}

const systemClock = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => {
    const handle = setTimeout(fn, ms);
    handle.unref?.();
    return handle;
  },
  clearTimeout: (handle) => clearTimeout(handle),
};

/** Why a board cannot work in its directory, or null: it has none, or one that is not an absolute path. */
const folderProblem = (board) => (!board?.source?.folder ? PUMP_TEXT.noFolder : !isAbsolute(board.source.folder) ? PUMP_TEXT.notAbsolute(board.source.folder) : null);
const isClosed = (ticket) => CLOSED.includes(roleOf(ticket.column));
/** A ticket's arrival as one key, `<ticket>@<arrival>`: what the pump leaves out of the queue's runs (`queueRecords`). */
export const keyOf = (ticket, arrival) => `${ticket}@${arrival}`;
/**
 * The calls the board's queue (board.js `workFor`) reads, without those on a ticket's arrival the pump tries again
 * (`skip`: after a temporary failure of the team, or a resumed start that fell back to a new conversation), so that
 * the queue offers that arrival again instead of reading it as called already. Pure.
 * @param {{ ticket: string | null, arrival: number | null }[]} records  the board's call records
 * @param {string[]} skip  the keys (`keyOf`) left out
 */
export const queueRecords = (records, skip) => records.filter((record) => !skip.includes(keyOf(record.ticket, record.arrival)));
/**
 * How long the `failures`-th temporary failure of a team in a row waits before the team is tried again: from
 * `PUMP_LIMITS.first`, doubled each time, to `PUMP_LIMITS.most`. Pure.
 * @param {number} failures  the temporary failures in a row, from 1
 */
export const waitAfter = (failures) => Math.min(PUMP_LIMITS.first * 2 ** (failures - 1), PUMP_LIMITS.most);
/** An item of the queue as one key: its kind, ticket, arrival and actor. */
const itemKey = (item) => `${item.kind}:${item.ticket}@${item.arrival}:${item.actor}`;
/**
 * What the pump keeps of a board: `running`, the calls in progress by run id; `closing`, the tickets whose folder
 * was made for a call not launched yet, closed if its launch does not go through.
 */
const emptyData = () => ({ running: {}, waiting: null, failures: 0, waits: {}, skip: [], fresh: [], prepared: null, problem: null, held: {}, blocked: [], closing: [] });
/** The team's lead session of a run: its session for the node it resumed, else for its first harness node. */
export const leadSession = (run) => {
  const lead = run?.resume?.node ?? run?.workflow?.nodes?.find((node) => node.kind === "harness")?.id;
  return lead ? (run?.sessions?.[lead] ?? null) : null;
};
const ticketIn = (state, ticketId) => state.tickets.find((ticket) => ticket.id === ticketId) ?? null;
/** The story a ticket is under: its topmost ancestor, itself when it has no parent. */
const rootOf = (state, ticket) => {
  let found = ticket;
  for (let seen = 0; found?.parent && seen < 100; seen += 1) found = ticketIn(state, found.parent) ?? found;
  return found;
};

/**
 * The tickets a call's context is saved on, the attention snapshot as one rule: every ticket the call created (the
 * rules record the call on it, `createdIn`), every other ticket it handed over and that is still open (`handed`, a
 * holder's ask on the ticket it holds), and the ticket it worked on when the call handed it over: a verdict that
 * takes it from the team (an advance, an ask, a return, a reopen, an approval), or an end with the ticket waiting
 * for tickets the call created. Whenever such a ticket comes back to the team, the team is called on a
 * branch of that context (`launch`); a closed one does not come back, and what it keeps is carried on by the rules
 * (a peer review's next round). A call that ends without handing its ticket over saves nothing on it: the ticket
 * keeps the context of the last call that did.
 */
export function savedOn(state, running, worked, verdict) {
  const on = state.tickets.filter((ticket) => ticket.createdIn === running.run && ticket.creator === running.actor).map((ticket) => ticket.id);
  for (const ticketId of running.handed) if (!on.includes(ticketId) && ticketIn(state, ticketId) && !isClosed(ticketIn(state, ticketId))) on.push(ticketId);
  const waitsForOwn = Boolean(worked) && (worked.dependsOn ?? []).some((dependency) => ticketIn(state, dependency)?.createdIn === running.run);
  if (worked && (verdict || waitsForOwn) && !on.includes(worked.id)) on.push(worked.id);
  return on;
}

/**
 * Whether a call gave its team's verdict, the pump's one test at its end: it handed over a ticket other than its own
 * (`running.handed`), or its own ticket arrived again since the call began, is no longer the team's, is closed, or is
 * gone; an idle call, whether it created a ticket. A call without one counts an attempt. Pure.
 * @param {object} state  the board's state when the call ended
 * @param {{ run: string, ticket: string | null, arrival: number | null, actor: string, handed: string[] }} running
 */
export function gaveVerdict(state, running) {
  const worked = running.ticket ? ticketIn(state, running.ticket) : null;
  return running.handed.length > 0 || (running.ticket ? !worked || worked.arrival !== running.arrival || worked.assignee !== running.actor || isClosed(worked) : state.tickets.some((ticket) => ticket.createdIn === running.run));
}

/**
 * The ticket other than its own that one act of a call's team handed over, or null: an act of the call's actor (no
 * two calls share a team) whose ticket it moved or assigned, which is a verdict, as a holder's ask on the ticket it
 * holds is. The acted ticket is the one the act's first event is on; a cascade the act caused on other tickets is not
 * the team's hand-over. Its own ticket is judged at its end (`gaveVerdict`), and a ticket it created is saved on as its
 * creation. Pure.
 * @param {{ ticket: string | null, actor: string, handed: string[] }} running  the call
 * @param {object[]} events  one act's events, as the boards API tells them
 * @returns {string | null}
 */
export function handedBy(running, events) {
  const ticket = events[0]?.type === "created" ? null : events[0]?.ticket;
  if (!ticket || events[0].actor !== running.actor || running.ticket === ticket || running.handed.includes(ticket)) return null;
  return events.some((event) => event.ticket === ticket && (event.type === "moved" || event.type === "assigned")) ? ticket : null;
}

/**
 * The board's acts at the end of a call, in their order, each with the key it is written down as done by: the call
 * recorded on the ticket it worked on (`call`); the team's context saved on every ticket `savedOn` names, when the
 * call has a session to save (`snapshot`); and, when the team gave no verdict and the end counts one, an attempt
 * (`attempt`), which the rules turn into the ticket going back, staying tried too often, or waiting for the tickets
 * the call filed. The pump's end of a call (`finish`) and anything that ends a call as the board does
 * (training-place.mjs) write these. Pure.
 * @param {object} state  the board when the call ended, before these acts
 * @param {{ run: string, ticket: string | null, arrival: number | null, actor: string, handed: string[] }} running
 * @param {{ verdict: boolean, session: string | null, start: "fresh" | "resumed", attempt: boolean, tokens?: object, cost?: number | null }} end
 *   `verdict` as `gaveVerdict` judged it; `session` the team's lead session (`leadSession`), null to save none;
 *   `start` how the call began; `attempt` whether an end without a verdict counts one; `tokens` and `cost` the call's
 * @returns {{ key: string, action: object }[]}
 */
export function endActs(state, running, { verdict, session, start, attempt, tokens = null, cost = null }) {
  const worked = running.ticket ? ticketIn(state, running.ticket) : null;
  const acts = [];
  if (worked) acts.push({ key: "call", action: { type: "call", ticket: running.ticket, actor: running.actor, run: running.run, start, ...(tokens ? { tokens } : {}), cost } });
  if (session) for (const ticket of savedOn(state, running, worked, verdict)) acts.push({ key: `snapshot:${ticket}`, action: { type: "snapshot", ticket, actor: running.actor, session, run: running.run } });
  if (!verdict && attempt) acts.push({ key: "attempt", action: { type: "attempt", ticket: running.ticket, actor: running.actor, arrival: running.arrival, run: running.run } });
  return acts;
}

/** The log group and environment a call's run is launched with: saved ones when they exist, else new ones. */
async function placesOf(runs, board, item, folder) {
  const groupName = `Board ${board.name}`.slice(0, 120);
  const group = ((await runs.readLogGroups?.()) ?? []).find((entry) => entry.name === groupName);
  const environment = ((await runs.readEnvironments?.()) ?? []).find((entry) => resolve(entry.folder) === resolve(folder));
  return {
    logGroup: group ? { id: group.id } : { name: groupName },
    environment: environment ? { id: environment.id } : { name: `${board.name}${item.ticket ? ` ${item.ticket}` : ""}`.slice(0, 120), folder },
  };
}

/**
 * The node a saved session belongs to: in the run that saved it, the node whose session it is, else its first
 * harness; when that run's record is gone, the first harness of the actor's workflow (the engine answers `fresh:
 * unavailable` if the session is gone too).
 */
async function nodeOf(runs, run, session, workflowId) {
  if (run) {
    const own = Object.entries(run.sessions ?? {}).find(([, id]) => id === session)?.[0];
    const node = own ?? run.workflow?.nodes?.find((item) => item.kind === "harness")?.id;
    if (node) return node;
  }
  const workflow = workflowId && runs.readWorkflow ? await runs.readWorkflow(workflowId) : null;
  return workflow?.nodes?.find((item) => item.kind === "harness")?.id ?? null;
}

/**
 * What an actor's earlier calls on a ticket left, for a fresh call on it: `{ calls, created }`, or null for none.
 * Only the calls that began after `since` (the ticket's last reopen) count: one before it gave its verdict.
 */
function earlierOf(state, records, item, since = null) {
  const before = records.filter((record) => record.ticket === item.ticket && record.actor === item.actor && !record.active && (!since || (record.startedAt ?? "") > since));
  if (!before.length) return null;
  const runIds = new Set(before.map((record) => record.id));
  const created = state.tickets.filter((ticket) => ticket.id !== item.ticket && ticket.creator === item.actor && runIds.has(ticket.createdIn));
  return { calls: before.length, created };
}

/**
 * The places a board's calls work in, made by the board's own code for the pump and for anything that runs a team as
 * the pump would (training-place.mjs): `placeOf` (where an item's call works, making its branch and worktree),
 * `inWork` (whether a folder is one of the board's work folders). `workspaces`
 * is board-workspaces.mjs's; `act(boardId, action)` the board's act; `live()` throws when the caller's task is
 * dropped; `log(message)` is told what went wrong bringing a folder up to date.
 * @param {{ workspaces: object, act: (id: string, action: object) => Promise<object>, live?: () => void, log?: (message: string) => void }} given
 */
export function callPlaces({ workspaces, act, live = () => {}, log = () => {} }) {
  /** Whether a folder is one of the board's work folders, `<home>/boards/<board>/work/<ticket>`, never the directory. */
  const inWork = (id, folder) => Boolean(folder) && resolve(folder).startsWith(dirname(resolve(workspaces.workFolder(id, "T-0"))) + sep);
  /** Who authors the commits of a ticket's work: by the creator of its story (`authorFor`), as `{ author, trailer }`. */
  async function commitOf(board, state, ticket, folder) {
    const creator = rootOf(state, ticket)?.creator;
    const actor = board.actors.find((item) => item.id === creator) ?? creator;
    const answer = await workspaces.authorFor(actor, { folder });
    return { author: `${answer.author.name} <${answer.author.email}>`, trailer: answer.trailer || "", env: answer };
  }

  /**
   * The branch a ticket's work is cut from: its parent's, made when it has none yet (a story's when its first child
   * is taken: a branch with no worktree, recorded with the system action `branch`), or the base for a ticket with no
   * parent. Answers `{ branch }` or `{ error }`.
   */
  async function parentBranch(id, folder, base, state, ticket) {
    const parent = ticket.parent ? ticketIn(state, ticket.parent) : null;
    if (!parent) return { branch: base };
    if (parent.branch) return { branch: parent.branch };
    const above = await parentBranch(id, folder, base, state, parent);
    if (above.error) return above;
    live();
    const made = await workspaces.branch(folder, { ticket: parent, parentBranch: above.branch });
    if (made.error) return made;
    const recorded = await act(id, { type: "branch", ticket: parent.id, branch: made.branch });
    if (recorded.refusal) return { error: recorded.refusal };
    parent.branch = made.branch;
    return { branch: made.branch };
  }

  /**
   * The branch a ticket's work was cut from, as `parentBranch` finds it but making nothing: the branch of the nearest
   * ticket above it that has one, else the base.
   */
  function branchAbove(state, base, ticket) {
    for (let parent = ticket.parent ? ticketIn(state, ticket.parent) : null; parent; parent = parent.parent ? ticketIn(state, parent.parent) : null) {
      if (parent.branch) return parent.branch;
    }
    return base;
  }

  /**
   * A ticket's work folder brought up to date with the branch it was cut from, before a call works there (the
   * workspaces' `update`): what was done, "forward", "merged", "conflict", "held", or null. A failure is logged, and
   * the call goes on in the folder as it is.
   */
  async function refresh(id, folder, ticket, from) {
    if (!workspaces.update || !from) return null;
    live();
    const answer = await workspaces.update(folder, { boardId: id, ticket, parentBranch: from });
    if (answer?.error) log(`the board could not bring the work of ${ticket.id} up to date with ${from}: ${answer.error}`);
    return answer?.updated ?? null;
  }

  /**
   * A ticket's own branch and worktree, cut from its parent's, its branch recorded, and brought up to date with that
   * branch (`refresh`). `{ branch, folder, from, updated }` or `{ error }`.
   */
  async function worktreeOf(id, folder, base, state, ticket) {
    const from = await parentBranch(id, folder, base, state, ticket);
    if (from.error) return from;
    live();
    const opened = await workspaces.open(folder, { boardId: id, ticket, parentBranch: from.branch });
    if (opened.error) return opened;
    if (ticket.branch !== opened.branch) {
      const recorded = await act(id, { type: "branch", ticket: ticket.id, branch: opened.branch });
      if (recorded.refusal) return { error: recorded.refusal };
      ticket.branch = opened.branch;
    }
    return { ...opened, from: from.branch, updated: await refresh(id, folder, ticket, from.branch) };
  }

  /**
   * The folder that has `branch` checked out for a call that reads or merges it, by the merger's choice
   * (`mergeFolder`): the directory when it holds the branch, the worktree of `holder` (a task's) when that holds it,
   * else the work folder of `ticketId`, made on the branch when it is not there. `{ folder, own, made }` or
   * `{ error }`: `own` when the folder is the work folder of `ticketId`, `made` when it was made now.
   */
  async function folderOn(id, folder, ticketId, branch, holder) {
    live();
    const where = await workspaces.mergeFolder(folder, { boardId: id, ticketId, into: branch, ...(holder ? { holder } : {}) });
    if (where.error) return where;
    const made = Boolean(where.made);
    return { folder: where.folder, made, own: made || resolve(where.folder) === resolve(workspaces.workFolder(id, ticketId)) };
  }

  /**
   * Where an item's call works (architecture section 9): an idle call, and a ticket with no work of its own (a
   * story), in the directory; a ticket with work in its own worktree; a review ticket in its task's worktree; a merge
   * where the merger merges into the receiving branch; a creator's review where the work it reviews is checked out
   * (`verify`), or in the directory for a ticket with no branch. `{ place, closeAfter? }` or `{ error }`: `closeAfter`
   * names the ticket whose work folder was made for this call alone, closed when the call ends.
   */
  async function placeOf(id, board, state, item, ready) {
    const { folder, base } = ready;
    const directory = { folder, branch: base };
    if (item.kind === "idle") return { place: directory };
    const ticket = structuredClone(ticketIn(state, item.ticket));
    if (item.kind === "review") {
      // A merge ticket has no branch of its own: its work is on the branch it merged into.
      if (ticket.type === "merge" && ticket.parent) {
        const merging = await mergePlace(id, state, ticket, base, folder);
        if (merging.error || !merging.place) return merging.error ? merging : { place: directory };
        return { place: { folder: merging.place.folder, branch: merging.place.branch, mergeBranch: merging.place.mergeBranch, verify: true }, ...(merging.own ? { closeAfter: ticket.id } : {}) };
      }
      if (!ticket.branch) return { place: directory };
      // A task's worktree while it is open; else a folder made on the branch for this call (a story's, say).
      const holder = WORK_TYPES.includes(ticket.type) ? workspaces.workFolder(id, ticket.id) : null;
      const where = await folderOn(id, folder, ticket.id, ticket.branch, holder);
      if (where.error) return where;
      // A task's own worktree stays while the task is open; any other folder of its own was made for this call.
      const once = holder ? where.made : where.own;
      // The branch the work started from, for the review to compare with; a task's work is brought up to date with it.
      const from = branchAbove(state, base, ticket);
      const updated = holder && resolve(where.folder) === resolve(holder) ? await refresh(id, folder, ticket, from) : null;
      return { place: { folder: where.folder, branch: ticket.branch, verify: true, ...(from ? { from } : {}), updated }, ...(once ? { closeAfter: ticket.id } : {}) };
    }
    if (WORK_TYPES.includes(ticket.type)) {
      const opened = await worktreeOf(id, folder, base, state, ticket);
      if (opened.error) return opened;
      return { place: { folder: opened.folder, branch: opened.branch, from: opened.from, worktree: true, updated: opened.updated, commit: await commitOf(board, state, ticket, folder) } };
    }
    if (ticket.type === "review" && ticket.parent) {
      const task = structuredClone(ticketIn(state, ticket.parent));
      if (!task) return { place: directory };
      const opened = await worktreeOf(id, folder, base, state, task);
      if (opened.error) return opened;
      return { place: { folder: opened.folder, branch: opened.branch, from: opened.from, review: true, updated: opened.updated } };
    }
    if (ticket.type === "merge" && ticket.parent) {
      const merging = await mergePlace(id, state, ticket, base, folder);
      if (merging.error) return merging;
      if (!merging.place) return { place: directory };
      return { place: { ...merging.place, merge: true, commit: await commitOf(board, state, ticket, folder) }, ...(merging.own ? { closeAfter: ticket.id } : {}) };
    }
    return { place: directory };
  }

  /**
   * Where a merge ticket's branch is merged: a folder with the receiving branch checked out (the task's worktree for
   * a ticket under a task). `{ place: { folder, branch, mergeBranch }, own }`, `{ place: null }` when there is nothing
   * to merge, or `{ error }`. `own`: the folder is the merge ticket's own, made for its call.
   */
  async function mergePlace(id, state, ticket, base, folder) {
    const merged = ticketIn(state, ticket.parent);
    const receiving = merged?.parent ? ticketIn(state, merged.parent) : null;
    const into = receiving ? receiving.branch : base;
    if (!merged?.branch || !into) return { place: null };
    // A ticket under a task merges into the task's branch, checked out in its worktree: the merger works there.
    const holder = receiving && WORK_TYPES.includes(receiving.type) ? workspaces.workFolder(id, receiving.id) : null;
    const where = await folderOn(id, folder, ticket.id, into, holder);
    if (where.error) return where;
    return { place: { folder: where.folder, branch: into, mergeBranch: merged.branch }, own: where.own };
  }

  return { inWork, placeOf };
}

/**
 * What the pump launches a team with for an item of a board's queue (board.js `workFor`): the body of the runs API's
 * `launch`, `{ workflowId, name, logGroup, environment, board, message, session? }`, with the first message and its
 * context (board-messages.mjs `messageFor`), the board link (`board.start` "fresh" or "resumed"), and, when the ticket
 * keeps the team's saved context and the call does not start `fresh`, the session it resumes. It reads, and changes
 * nothing. `state` is the board's state the call starts on: for a `take`, after the take. `place` is the folder the
 * call works in, as the pump makes it (`{ folder, branch, ... }`); `records` the board's runs (`readBoardRuns`);
 * `ticket(id)` a ticket with its text (boards-api.mjs `readTicket`); `runs` the runs API's reads (`findRun`, and
 * `readWorkflow`, `readLogGroups`, `readEnvironments` when it has them).
 * @param {object} board
 * @param {object} state
 * @param {{ kind: "take" | "review" | "idle", ticket: string | null, actor: string, arrival: number | null }} item
 * @param {{ place: { folder: string }, records: object[], fresh?: boolean, ticket: (id: string) => Promise<object | null>, runs: { findRun: Function, readWorkflow?: Function, readLogGroups?: Function, readEnvironments?: Function } }} reads
 */
export async function launchInputs(board, state, item, { place, records, fresh = false, ticket: readTicket, runs }) {
  const actor = board.actors.find((entry) => entry.id === item.actor);
  const read = (ticketId) => (ticketId ? readTicket(ticketId) : null);
  // Resumed when the ticket keeps the actor's saved context.
  let session = null;
  let resume = null;
  const snapshot = item.ticket ? ticketIn(state, item.ticket)?.snapshots?.[item.actor] : null;
  if (snapshot && !fresh) {
    const saved = snapshot.run ? await runs.findRun(snapshot.run) : null;
    const node = await nodeOf(runs, saved, snapshot.session, actor.workflowId);
    if (node) {
      session = { node, id: snapshot.session, fork: true };
      resume = { since: records.find((record) => record.id === snapshot.run)?.endedAt ?? saved?.endedAt ?? null };
    }
  }
  const ticket = await read(item.ticket);
  const parent = await read(ticket?.parent);
  const root = ticket ? rootOf(state, ticket) : null;
  const story = root && root.id !== ticket.id && root.id !== parent?.id ? await read(root.id) : null;
  const children = [];
  if (item.kind === "review") for (const child of state.tickets.filter((entry) => entry.parent === item.ticket).slice(0, 30)) children.push(await read(child.id));
  // A ticket reopened since the actor's last call on it came back to it: a fresh call is told so, with the note.
  const back = item.kind === "take" ? ((ticket?.notes ?? []).findLast((note) => note.kind === "reopen") ?? null) : null;
  const reopened = back && !session && (ticket.calls ?? []).some((entry) => entry.actor === item.actor && typeof entry.at === "string" && entry.at < back.at) ? back : null;
  // Calls before the ticket last went back to wait for what it depends on gave their verdict: they are not earlier calls.
  const since = [back?.at, (ticket?.notes ?? []).findLast((note) => Array.isArray(note.waits))?.at].filter((at) => typeof at === "string").sort().at(-1) ?? null;
  const earlier = item.kind === "take" && !session ? earlierOf(state, records, item, since) : null;
  const message = messageFor(item, { board, state, ticket, parent, story, children, place: { ...place, commit: place.commit ? { author: place.commit.author, trailer: place.commit.trailer } : undefined }, resume, earlier, reopened });
  return {
    workflowId: actor.workflowId,
    name: `${board.name}: ${item.ticket ?? "idle"} ${actor.name}`.slice(0, 120),
    ...(await placesOf(runs, board, item, place.folder)),
    board: { id: board.id, ticket: item.ticket, arrival: item.arrival, actor: item.actor, start: message.start },
    message: { text: message.text, context: message.context },
    ...(session ? { session } : {}),
  };
}

/**
 * The files a project with no rules of its own is given (board-workspaces.mjs `prepare`): every file under `folder`
 * (`boards/littlewhale/rules` in LittleWhale's source), as `{ path, text }` with its path relative to it. None when the
 * folder does not exist.
 * @param {string} folder
 * @returns {Promise<{ path: string, text: string }[]>}
 */
export async function readRulesTemplate(folder) {
  const found = [];
  const walk = async (dir) => {
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch (error) {
      if (error.code === "ENOENT") return;
      throw error;
    }
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) await walk(path);
      else if (entry.isFile()) found.push({ path: relative(folder, path).split(sep).join("/"), text: await readFile(path, "utf8") });
    }
  };
  await walk(folder);
  return found;
}

/**
 * The pump. `boards` is the boards API's handler (`readBoards`, `readBoard`, `readState`, `readTicket`, `act`,
 * `pause`, `on`); `runs` the runs API's (`launch`, `onChange`, `readBoardRuns`, `findRun`, `readEnvironments?`,
 * `readLogGroups?`) with `stop(runId)` (answering `{ error }` when it refuses) and `readWorkflow?(id)`; `workspaces` board-workspaces.mjs's; `rules()` the files a project with no
 * rules gets; `clock` `{ now, setTimeout, clearTimeout }`; `log(message, error?)`. With `home` and `writeState` (the
 * server's atomic write) what it must remember is kept in `<home>/boards/<board>/pump.json`, else in memory only.
 * Answers `{ start, stop, halt, reset, closeAllWork, kick, status, settle, beforeDelete, uncommitted }`; `stop`, `reset` and
 * `closeAllWork` are async.
 */
export function boardPump({ boards, runs, workspaces: given, rules = async () => [], clock = systemClock, log = (message, error) => console.error(`LittleWhale: ${message}`, error ?? ""), home = null, writeState = null }) {
  // The workspaces' calls under way (git, a setup), so that `closeAllWork` lets them end before it closes the folders:
  // a work folder being opened is then closed with the rest, never made after them.
  const busy = new Set();
  const workspaces = new Proxy(given, {
    get(target, name) {
      const value = Reflect.get(target, name);
      if (typeof value !== "function") return value;
      return (...args) => {
        const answer = value.apply(target, args);
        if (answer && typeof answer.then === "function") {
          const done = Promise.resolve(answer).catch(() => {});
          busy.add(done);
          done.then(() => busy.delete(done));
        }
        return answer;
      };
    },
  });
  /** Each board's memory: its queue of work, whether a pass is queued, its timer, its stored data, whether paused. */
  const memory = new Map();
  const unsubscribe = [];
  let stopped = true;
  // Each stop or reset starts a new generation: a board's task begun before it does nothing more (`live`).
  let generation = 0;
  // From `halt` to the end of the `reset` that follows it, no task runs or goes on, and nothing is looked at.
  let halted = false;
  const task = new AsyncLocalStorage();
  /** Throws `Dropped` inside a task of an earlier generation, or while the pump is halted, before it changes anything. */
  const live = () => {
    const started = task.getStore();
    if (started !== undefined && (halted || started !== generation)) throw new Dropped();
  };

  const mem = (id) => {
    // `starting`: the calls whose work folder is being set up, by item key, each holding its slot; `setups`, their tasks.
    if (!memory.has(id)) memory.set(id, { chain: Promise.resolve(), queued: null, timer: null, retry: null, held: null, blocked: null, data: null, paused: false, deleting: null, starting: new Map(), setups: new Set(), asked: 0 });
    return memory.get(id);
  };
  const fileOf = (id) => (home ? join(home, "boards", id, "pump.json") : null);

  async function load(id) {
    const m = mem(id);
    if (m.data) return m.data;
    let stored = null;
    if (fileOf(id)) {
      try {
        stored = JSON.parse(await readFile(fileOf(id), "utf8"));
      } catch (error) {
        if (error.code !== "ENOENT") log(`the pump could not read ${fileOf(id)}; it starts that board afresh.`, error);
      }
    }
    m.data = { ...emptyData(), ...(stored && typeof stored === "object" ? stored : {}) };
    return m.data;
  }

  async function save(id) {
    live();
    const m = mem(id);
    m.data.skip = m.data.skip.slice(-PUMP_LIMITS.keys);
    m.data.fresh = m.data.fresh.slice(-PUMP_LIMITS.keys);
    // A board deleted meanwhile has no folder to write into: nothing is kept of it.
    if (!fileOf(id) || !writeState || !(await boards.readBoard(id))) return;
    live();
    await writeState(fileOf(id), m.data);
  }

  /**
   * Run `work` after every task already queued for the board, one at a time per board, in the generation it was
   * queued in. Answers its result, or its error (`chain` logs the error instead; a dropped task is not an error).
   */
  function queue(id, work) {
    const m = mem(id);
    const born = generation;
    const next = m.chain.then(() => (born === generation && !halted ? task.run(born, work) : undefined));
    m.chain = next.catch((error) => {
      if (!(error instanceof Dropped) && !error?.quiet) log(`the pump failed on the board ${id}.`, error);
    });
    return next;
  }
  const chain = (id, work) => queue(id, work).catch(() => {});

  /** The board's acts, the runs' launches and stops, and git: never from a task of an earlier generation. */
  const act = async (id, action) => {
    live();
    return boards.act(id, action);
  };

  /** Look at the board for work: a storm of kicks makes one pass, queued after what the board is doing. */
  function kick(id) {
    if (stopped || halted) return Promise.resolve();
    const m = mem(id);
    if (m.queued) return m.queued;
    m.queued = chain(id, async () => {
      m.queued = null;
      await look(id);
    });
    return m.queued;
  }

  /** A pass of the board's, inside its queue: whatever went wrong preparing a call is a wait, as a temporary failure is. */
  async function look(id, options) {
    try {
      await pass(id, options);
      const data = await load(id);
      if (data.failures && !boardWaits(data)) {
        data.failures = 0;
        data.waiting = null;
        await save(id);
      }
    } catch (error) {
      if (error instanceof Dropped) throw error;
      log(`the pump failed on the board ${id}.`, error);
      await wait(id, PUMP_TEXT.failed(error));
    }
  }

  /** Wait until the board's queue is empty and no work folder of its is being set up, including what that queued. */
  async function settle(id) {
    const m = mem(id);
    for (let seen = null; seen !== m.chain || m.setups.size;) {
      seen = m.chain;
      await seen;
      await Promise.all([...m.setups]);
      await new Promise((done) => setImmediate(done));
    }
  }

  /**
   * While a merge is held by the person's uncommitted changes, the board looks again every minute by itself: nothing
   * tells the server when the person commits or discards them.
   */
  function holdRetry(id, data) {
    const m = mem(id);
    const holding = Object.keys(data.held ?? {}).length > 0;
    if (!holding || stopped) {
      if (m.held) clock.clearTimeout(m.held);
      m.held = null;
      return;
    }
    if (m.held) return;
    m.held = clock.setTimeout(() => {
      m.held = null;
      kick(id);
    }, PUMP_LIMITS.first);
  }

  /** While items are passed over for their place and nothing could run, the board looks again after a fixed time. */
  function blockRetry(id, waiting) {
    const m = mem(id);
    if (m.blocked) clock.clearTimeout(m.blocked);
    m.blocked = null;
    if (!waiting || stopped) return;
    m.blocked = clock.setTimeout(() => {
      m.blocked = null;
      kick(id);
    }, PUMP_LIMITS.blocked);
  }

  function arm(id) {
    const m = mem(id);
    if (m.timer) clock.clearTimeout(m.timer);
    m.timer = null;
    const until = m.data ? waitsOf(m.data).map((entry) => Date.parse(entry.until)).sort((a, b) => a - b)[0] ?? null : null;
    if (until !== null && !stopped) m.timer = clock.setTimeout(() => {
      m.timer = null;
      kick(id);
    }, Math.max(0, until - clock.now()));
  }

  /**
   * Stop launching on a board and say why: the board is paused, and its status carries the problem, a sentence, or
   * `{ message, ask, folder }` when the person is asked something about the folder (`ask: "make"`: make it a
   * repository), which the status line offers to do.
   */
  async function halt(id, problem) {
    const data = await load(id);
    data.problem = problem;
    await save(id);
    log(typeof problem === "string" ? problem : problem.message);
    live();
    await boards.pause(id);
  }

  /** The waits in place: the board's own (`waiting`), and each team's after its call failed for a while (`waits`). */
  const waitsOf = (data) => [data.waiting, ...Object.values(data.waits)].filter((entry) => entry && Date.parse(entry.until) > clock.now());
  /** Whether the board waits after the pump could not prepare a call (`wait`): nothing is launched meanwhile. */
  const boardWaits = (data) => Boolean(data.waiting) && Date.parse(data.waiting.until) > clock.now();
  /** Whether a team waits after its call failed for a while: its items are left for others meanwhile. */
  const teamWaits = (data, actor) => Boolean(data.waits[actor]) && Date.parse(data.waits[actor].until) > clock.now();

  /**
   * Try the board's next call again later, saying why: the pump itself could not prepare it. The wait doubles from a
   * minute to fifteen, for as long as it takes, and the count starts again once a look goes through (`look`).
   */
  async function wait(id, reason) {
    const data = await load(id);
    data.failures += 1;
    data.waiting = { reason, until: new Date(clock.now() + waitAfter(data.failures)).toISOString() };
    await save(id);
    arm(id);
  }

  // The place a call works in.

  /** The directory made ready the first time the board works in it: `{ folder, base }`, or null when refused. */
  async function prepared(id, board) {
    const data = await load(id);
    const folder = board.source.folder;
    if (data.prepared?.folder === folder) return data.prepared;
    const given = await rules();
    live();
    const answer = await workspaces.prepare(folder, { rules: given });
    if (answer.refusal) {
      await halt(id, answer.ask ? { message: answer.refusal, ask: answer.ask, folder } : answer.refusal);
      return null;
    }
    if (answer.note) log(`the board ${board.name}: ${answer.note}`);
    data.prepared = { folder, base: answer.base };
    await save(id);
    return data.prepared;
  }

  const { inWork, placeOf } = callPlaces({ workspaces, act, live, log });

  /** Whether the board's setup command runs in `folder` before a call there: never in the directory, nothing for none. */
  const setsUp = (id, board, folder) => Boolean(board.source?.setup?.trim()) && inWork(id, folder) && Boolean(workspaces.setup);

  /**
   * The board's setup command (`source.setup`) run in a call's work folder, once per folder (the workspaces keep which
   * ran), before the call is launched (`setsUp`). Its output goes to the log; the status says which ticket's folder is
   * being set up while it runs. It is stopped at once by a pause, a stop or reset of the pump, or the board's deletion
   * (`stopSetup`). Answers `{ ran }` when the folder is ready (whether the command ran now), `{ error }` (why it could
   * not be set up, a sentence), or `{ aborted: true }`.
   */
  async function setUp(board, folder, signal) {
    const command = board.source.setup.trim();
    live();
    const answer = await workspaces.setup(folder, { command, signal });
    live();
    if (answer?.ran) log(`the board ${board.name} ran its setup command ${JSON.stringify(command)} in ${folder}${answer.aborted ? ", which it stopped" : answer.error ? ", which failed" : ""}. Its output:\n${answer.output ?? ""}`);
    if (answer?.aborted) return { aborted: true };
    return answer?.error ? { error: PUMP_TEXT.setupFailed(folder, answer.error) } : { ran: Boolean(answer?.ran) };
  }

  /** Stop every setup command that runs for the board now: what each was for is not launched. */
  const stopSetup = (m) => {
    for (const starting of m?.starting?.values() ?? []) starting.abort.abort();
  };

  /** The board's calls in progress, as the pump keeps them. */
  const callsOf = (data) => Object.values(data.running ?? {});
  /** How many calls the board may have at once. */
  const slotsOf = (board) => board.settings.concurrency;
  /** The calls that hold a slot: those in progress and those whose work folder is being set up. */
  const holding = (data, m) => [...callsOf(data), ...m.starting.values()];
  /** Whether an item shares a team or a ticket with a call that holds a slot (`except`, an item key, left out). */
  const sharesWith = (data, m, item, except = null) => holding(data, m).some((other) => (except === null || other.key !== except) && (other.actor === item.actor || (item.ticket !== null && other.ticket === item.ticket)));
  /** The folders the calls that hold a slot work in (`except`, an item key, left out), resolved. */
  const busyFolders = (data, m, except = null) => new Set(holding(data, m).filter((other) => (except === null || other.key !== except) && other.folder).map((other) => resolve(other.folder)));

  /**
   * The folders an item's call may work in, known before its place is made, so that a folder a call works in is not
   * touched for another: a ticket's own work folder, its task's for a review ticket, the receiving one for a merge,
   * the directory for anything else. Where the place depends on what git holds (the folder a creator's review or a
   * merge into the base is given), the place made is checked again (`pass`).
   */
  function foldersFor(id, state, item, directory) {
    if (item.kind === "idle") return [directory];
    const ticket = ticketIn(state, item.ticket);
    if (!ticket) return [directory];
    const own = (ticketId) => workspaces.workFolder(id, ticketId);
    if (ticket.type === "merge" && ticket.parent) {
      const receiving = ticketIn(state, ticketIn(state, ticket.parent)?.parent);
      return receiving && WORK_TYPES.includes(receiving.type) ? [own(receiving.id)] : [directory, own(ticket.id)];
    }
    if (item.kind === "review") return ticket.branch ? [own(ticket.id)] : [directory];
    if (WORK_TYPES.includes(ticket.type)) return [own(ticket.id)];
    if (ticket.type === "review" && ticket.parent) return [own(ticket.parent)];
    return [directory];
  }

  /**
   * Whether an item whose folder was set up, which can take minutes, may still be launched: the board is still there,
   * not paused or being deleted, no more calls hold a slot than it allows, and the rules still offer the same item.
   */
  async function stillOffered(id, data, starting) {
    const m = mem(id);
    if (deleting(m)) return false;
    const board = await boards.readBoard(id);
    if (!board) return false;
    const state = await boards.readState(id);
    if (state.paused) return false;
    if (holding(data, m).length > slotsOf(board) || sharesWith(data, m, starting.item, starting.key)) return false;
    const records = await runs.readBoardRuns(id);
    return workFor(board, state, queueRecords(records, data.skip)).some((other) => itemKey(other) === starting.key);
  }

  // Launching.

  /** Whether a deletion of the board is asked now, or was let through a moment ago: nothing new starts on it. */
  const deleting = (m) => m.asked > 0 || (m.deleting !== null && clock.now() - m.deleting < PUMP_LIMITS.deleting);

  /**
   * The tickets whose branch must now go into another, derived from the state alone so that none is lost to a stop
   * of the server, a halt, or a directory that had a problem when its `merge` event came: done, with a branch, not a
   * merge ticket, with no merge ticket open under it, and with no parent or a parent whose branch exists (else it
   * waits for that branch: `merge-waits`).
   */
  function pendingMerges(state) {
    return state.tickets.filter((ticket) => {
      if (roleOf(ticket.column) !== "done" || !ticket.branch || ticket.type === "merge") return false;
      if (state.tickets.some((child) => child.parent === ticket.id && child.type === "merge" && !isClosed(child))) return false;
      return !ticket.parent || Boolean(ticketIn(state, ticket.parent)?.branch);
    });
  }

  /**
   * A ticket's branch goes into its parent's, or the directory's: a fast-forward when git can (`merge-done`), else a
   * merge ticket. Into a task's branch, which its worktree has checked out, git moves it there, and into the
   * directory's branch there, only while no call works in that folder; else it waits for the next look. False when the directory was refused (the board is halted).
   */
  async function merge(id, board, state, ticket) {
    const ready = await prepared(id, board);
    if (!ready) return false;
    const parent = ticket.parent ? ticketIn(state, ticket.parent) : null;
    const into = parent ? parent.branch : ready.base;
    const data = await load(id);
    const busy = busyFolders(data, mem(id));
    if (into === ready.base && busy.has(resolve(board.source.folder))) return true;
    const held = parent && WORK_TYPES.includes(parent.type) ? workspaces.workFolder(id, parent.id) : null;
    if (held && busy.has(resolve(held))) return true;
    live();
    const done = await workspaces.fastForward(board.source.folder, { branch: ticket.branch, into, ...(held ? { allowWorktree: true } : {}) });
    data.held ??= {};
    if (!done.merged && done.dirty) {
      // The person's uncommitted changes are in the way: no merger can help, so the merge waits for the person, said
      // once on the ticket and in the board's status, and is tried at every look.
      if (data.held[ticket.id] !== done.reason) {
        const noted = await act(id, { type: "merge-held", ticket: ticket.id, note: PUMP_TEXT.mergeHeld(done.reason) });
        if (noted.refusal) log(`the board ${board.name}: ${noted.refusal}`);
        data.held[ticket.id] = done.reason;
        await save(id);
      }
      return true;
    }
    if (data.held[ticket.id]) {
      delete data.held[ticket.id];
      await save(id);
    }
    const answer = await act(id, { type: done.merged ? "merge-done" : "merge-ticket", ticket: ticket.id });
    if (!done.merged) log(`the board ${board.name} asks a merger to merge ${ticket.branch} into ${into}: ${done.reason}`);
    if (answer.refusal) log(`the board ${board.name}: ${answer.refusal}`);
    // The merge ticket is a creation of the call that approved the ticket: its creator's context of that call is saved on it.
    const made = done.merged || answer.refusal ? null : answer.state.tickets.findLast((item) => item.parent === ticket.id && item.type === "merge");
    if (made?.createdIn && !made.snapshots?.[made.creator]) await saveContext(id, made.id, made.creator, made.createdIn);
    return true;
  }

  /** An actor's context saved on a ticket: the lead session of the run `runId`, when the run and its session exist. */
  async function saveContext(id, ticketId, actor, runId) {
    const session = leadSession(await runs.findRun(runId));
    if (!session) return;
    const answer = await act(id, { type: "snapshot", ticket: ticketId, actor, session, run: runId });
    if (answer.refusal) log(`the pump could not save ${actor}'s context on ${ticketId}: ${answer.refusal}`);
  }

  /**
   * One look at a board: the merges it owes, then, while it has a free slot, the rules' queue taken in its order: the
   * first item that shares no team, ticket or place with a call in progress, and whose place can be made, is launched,
   * or its work folder set up first (`setsUp`), then the queue is read again for the next slot. `over`: items already
   * passed over in this look, `{ item, reason }` (a setup that failed).
   */
  async function pass(id, { over = [] } = {}) {
    const m = mem(id);
    if (deleting(m)) return;
    const board = await boards.readBoard(id);
    if (!board) return;
    let state = await boards.readState(id);
    const data = await load(id);
    m.paused = Boolean(state.paused);
    if (state.paused) return;
    // A board with no directory, or one that is not an absolute path, waits for one; its status says so (`status`).
    if (folderProblem(board)) return;
    const owed = pendingMerges(state);
    // A held merge whose ticket is no longer owed one (the person moved it on) is forgotten.
    const stale = Object.keys(data.held ?? {}).filter((ticketId) => !owed.some((ticket) => ticket.id === ticketId));
    if (stale.length) {
      for (const ticketId of stale) delete data.held[ticketId];
      await save(id);
    }
    for (const ticket of owed) if (!(await merge(id, board, state, ticket))) return;
    holdRetry(id, data);
    if (boardWaits(data)) {
      if (!m.timer) arm(id);
      return;
    }
    let records = await runs.readBoardRuns(id);
    // Runs launched before a stop of the server that the pump had not written down yet. A folder made for a call is
    // that call's to close when it ends.
    const adopted = records.filter((record) => record.active && !data.running[record.id]);
    for (const record of adopted) {
      const found = await runs.findRun(record.id);
      const environment = found ? ((await runs.readEnvironments?.()) ?? []).find((entry) => entry.id === found.environmentId) : null;
      const closeAfter = record.ticket && data.closing.includes(record.ticket) ? record.ticket : null;
      data.closing = data.closing.filter((ticketId) => ticketId !== closeAfter);
      data.running[record.id] = { run: record.id, ticket: record.ticket, arrival: record.arrival, actor: record.actor, kind: record.ticket ? "take" : "idle", start: record.start, since: record.startedAt, folder: environment?.folder ?? null, stopping: null, reason: null, done: [], handed: [], closeAfter };
    }
    if (adopted.length) await save(id);
    // A folder made for a call whose launch did not go through (a stop, a reset, a crash in the middle) is closed.
    const settingUp = new Set([...m.starting.values()].map((starting) => starting.closeAfter).filter(Boolean));
    const left = data.closing.filter((ticketId) => !settingUp.has(ticketId));
    for (const ticketId of left) {
      await closeWork(id, board, ticketId, { keepBranch: true });
      data.closing = data.closing.filter((other) => other !== ticketId);
      await save(id);
    }
    // The first item whose place can be made: one that cannot (a lock, a timeout, a branch held elsewhere) is passed
    // over, said in the status, and offered again at the next look; the board waits only when none could be.
    const blocked = over.map(({ item, reason }) => ({ ticket: item.ticket, reason }));
    const seen = new Set(over.map(({ item }) => itemKey(item)));
    const passOver = (candidate, reason) => {
      blocked.push({ ticket: candidate.ticket, reason });
      log(`the board ${board.name} passed over ${candidate.ticket ?? "an idle call"} for ${candidate.actor}: ${reason}`);
    };
    // A look with no free slot leaves the last look's word on what it passed over.
    let looked = over.length > 0;
    while (holding(data, m).length < slotsOf(board)) {
      looked = true;
      state = await boards.readState(id);
      if (state.paused) break;
      records = await runs.readBoardRuns(id);
      const items = workFor(board, state, queueRecords(records, data.skip));
      const candidate = items.find((item) => !seen.has(itemKey(item)) && !sharesWith(data, m, item) && !teamWaits(data, item.actor));
      if (!candidate) break;
      seen.add(itemKey(candidate));
      const actor = board.actors.find((entry) => entry.id === candidate.actor);
      if (!actor?.workflowId) return halt(id, PUMP_TEXT.noWorkflow(actor?.name ?? candidate.actor));
      const ready = await prepared(id, board);
      if (!ready) return;
      // A place a call works in is not touched for another: the item waits for that call to end.
      if (foldersFor(id, state, candidate, board.source.folder).some((folder) => busyFolders(data, m).has(resolve(folder)))) continue;
      const found = await placeOf(id, board, state, candidate, ready);
      if (found.error) {
        passOver(candidate, PUMP_TEXT.place(found.error));
        continue;
      }
      if (busyFolders(data, m).has(resolve(found.place.folder))) {
        if (found.closeAfter) await closeWork(id, board, found.closeAfter, { keepBranch: true });
        continue;
      }
      // A folder made for this call alone is written down before anything can cut the launch short, so that it is
      // closed whatever happens: by the run's end once launched, else now (refused) or at the next look (stopped).
      if (found.closeAfter) {
        data.closing.push(found.closeAfter);
        await save(id);
      }
      if (setsUp(id, board, found.place.folder)) {
        startSetup(id, board, candidate, found);
        continue;
      }
      if ((await launch(id, board, candidate, found)) === "halted") return;
    }
    if (!looked) return;
    if (blocked.length || data.blocked?.length) {
      data.blocked = blocked;
      await save(id);
    }
    blockRetry(id, blocked.length > 0 && holding(data, m).length < slotsOf(board));
  }

  /**
   * An item's work folder set up outside the board's queue, holding the item's slot (`starting`), so that the calls
   * in progress are looked after meanwhile; then, in the queue, the item launched if the board still offers it, else
   * its folder made for it closed. A pause, a stop, a reset or a deletion stops the setup (`stopSetup`).
   */
  function startSetup(id, board, item, where) {
    const m = mem(id);
    const starting = { key: itemKey(item), item, ticket: item.ticket, actor: item.actor, folder: where.place.folder, closeAfter: where.closeAfter ?? null, since: new Date(clock.now()).toISOString(), abort: new AbortController() };
    m.starting.set(starting.key, starting);
    const job = (async () => {
      const setting = await setUp(board, starting.folder, starting.abort.signal);
      live();
      await queue(id, async () => {
        const data = await load(id);
        const ready = !setting.aborted && !setting.error && (await stillOffered(id, data, starting));
        m.starting.delete(starting.key);
        if (!ready) {
          if (starting.closeAfter) {
            await closeWork(id, board, starting.closeAfter, { keepBranch: true });
            data.closing = data.closing.filter((ticketId) => ticketId !== starting.closeAfter);
            await save(id);
          }
          if (setting.error) log(`the board ${board.name} passed over ${item.ticket ?? "an idle call"} for ${item.actor}: ${setting.error}`);
          // The slot is free again: the next item of the queue may take it, the one whose setup failed is passed over.
          if (!setting.aborted) await look(id, { over: setting.error ? [{ item, reason: setting.error }] : [] });
          return;
        }
        if ((data.blocked ?? []).some((entry) => entry.ticket === item.ticket)) {
          data.blocked = data.blocked.filter((entry) => entry.ticket !== item.ticket);
          await save(id);
        }
        await launch(id, await boards.readBoard(id), item, where);
      });
    })()
      .catch((error) => {
        if (!(error instanceof Dropped)) log(`the pump failed setting up ${starting.folder} on the board ${id}.`, error);
      })
      .finally(() => {
        m.starting.delete(starting.key);
        m.setups.delete(job);
      });
    m.setups.add(job);
  }

  /**
   * A call launched for an item whose place is made (`where`): the ticket taken in the team's name, the message
   * composed, resumed on the actor's context saved on the ticket when there is one, and the call written down among
   * those in progress. Answers "launched", "abandoned" (the take was refused: its folder made for it is closed), or
   * "halted" (the launch was refused: the board is paused).
   */
  async function launch(id, board, item, where) {
    const data = await load(id);
    const actor = board.actors.find((entry) => entry.id === item.actor);
    const { place } = where;
    const abandon = async () => {
      if (!where.closeAfter) return;
      await closeWork(id, board, where.closeAfter, { keepBranch: true });
      data.closing = data.closing.filter((ticketId) => ticketId !== where.closeAfter);
      await save(id);
    };
    const state = await boards.readState(id);
    const records = await runs.readBoardRuns(id);
    const fields = item.ticket ? ticketIn(state, item.ticket) : null;
    let current = state;
    if (item.kind === "take") {
      const taken = await act(id, { type: "take", ticket: item.ticket, actor: item.actor });
      if (taken.refusal) {
        log(`the board ${board.name} could not take ${item.ticket} for ${item.actor}: ${taken.refusal}`);
        await abandon();
        return "abandoned";
      }
      current = taken.state;
    }
    const fresh = data.fresh.includes(`${keyOf(item.ticket, item.arrival)}@${item.actor}`);
    const inputs = await launchInputs(board, current, item, { place, records, fresh, ticket: (ticketId) => boards.readTicket(id, ticketId), runs });
    // A call that may not commit leaves a work folder as it found it: whether it was clean is recorded now.
    const commits = mayCommit(item, fields);
    let clean = null;
    if (!commits && inWork(id, place.folder)) {
      live();
      const before = await workspaces.uncommitted(place.folder);
      clean = !before.error && before.count === 0 && before.halfway.length === 0;
    }
    live();
    const launched = await runs.launch(inputs);
    if (!launched?.run) {
      await abandon();
      await halt(id, PUMP_TEXT.launchRefused(actor.name, launched?.error ?? "no answer."));
      return "halted";
    }
    try {
      live();
    } catch (error) {
      // Stopped or reset while the launch was under way: the run it made is not left behind.
      await Promise.resolve(runs.stop(launched.run.id)).catch(() => {});
      throw error;
    }
    data.running[launched.run.id] = { run: launched.run.id, ticket: item.ticket, arrival: item.arrival, actor: item.actor, kind: item.kind, start: inputs.board.start, since: new Date(clock.now()).toISOString(), folder: place.folder, stopping: null, reason: null, done: [], handed: [], commits, closeAfter: where.closeAfter ?? null, restore: clean };
    data.closing = data.closing.filter((ticketId) => ticketId !== where.closeAfter);
    await save(id);
    return "launched";
  }

  // A run's changes.

  /** The last answer a harness of the run gave, or null. */
  function lastAnswer(run) {
    const harnesses = new Set((run.workflow?.nodes ?? []).filter((node) => node.kind === "harness").map((node) => node.id));
    return (run.messages ?? []).findLast((message) => harnesses.has(message.from) && !message.notice && !message.note && !message.steer && !message.show) ?? null;
  }

  /** Why a live run must be stopped, from what it is waiting on: `{ stopping, reason }`, or null while it works. */
  function judge(run, change = null) {
    const kind = change?.kind ?? (run.status === "paused" ? "paused" : openInteractions(run).length ? "waiting" : run.status === "running" && run.turn && !run.waitingOn?.length ? "waiting" : null);
    const reason = change?.reason ?? (kind === "paused" ? (run.messages?.at(-1)?.pausedAfterErrors ? "errors" : "other") : openInteractions(run)[0]?.kind ?? "turn");
    if (kind === "fresh") return { stopping: "fresh", reason: null };
    if (kind === "paused" && reason === "errors") return { stopping: "temporary", reason: PUMP_TEXT.pausedAfterErrors };
    if (kind !== "waiting") return null;
    const last = lastAnswer(run);
    if (reason === "turn" && last?.error) return { stopping: "temporary", reason: PUMP_TEXT.errorAnswer(last.text) };
    return { stopping: "unattended", reason: PUMP_TEXT.waitedForPerson(reason) };
  }

  /**
   * Stop a run the board cannot leave as it is, remembering why, so that its end is judged by that. A stop that fails
   * leaves the run going: the reason is forgotten and the board's calls looked at again after a while (`rejudge`).
   */
  async function stopFor(id, run, verdict) {
    const data = await load(id);
    const running = data.running[run.id];
    if (!running || running.stopping) return;
    running.stopping = verdict.stopping;
    running.reason = verdict.reason;
    await save(id);
    live();
    let answer;
    try {
      answer = await runs.stop(run.id);
    } catch (error) {
      answer = { error: error?.message ?? String(error) };
    }
    if (!answer?.error) return;
    log(PUMP_TEXT.stopFailed(answer.error));
    if (!data.running[run.id]) return;
    running.stopping = null;
    running.reason = null;
    await save(id);
    const m = mem(id);
    if (m.retry || stopped) return;
    m.retry = clock.setTimeout(() => {
      m.retry = null;
      chain(id, () => rejudge(id));
    }, PUMP_LIMITS.first);
  }

  /** The board's calls in progress looked at again: one ended is finished; one waiting on what nobody answers is stopped. */
  async function rejudge(id) {
    const data = await load(id);
    for (const runId of Object.keys(data.running)) {
      const running = data.running[runId];
      if (!running) continue;
      const run = await runs.findRun(runId);
      if (!run || !isActive(run)) {
        await finish(id, runId);
        continue;
      }
      // A stop asked before a restart, or that failed, is asked again.
      const asked = running.stopping ? { stopping: running.stopping, reason: running.reason } : null;
      if (asked) running.stopping = null;
      const verdict = asked ?? judge(run);
      if (verdict) await stopFor(id, run, verdict);
    }
  }

  async function onRun(change) {
    const id = change.run?.board?.id;
    if (!id) return;
    const data = await load(id);
    if (!data.running[change.run.id]) return;
    if (change.kind === "ended") return finish(id, change.run.id);
    const verdict = judge(change.run, change);
    if (verdict) await stopFor(id, change.run, verdict);
  }

  /**
   * A call has ended: recorded on its ticket, the team's context saved (`savedOn`), then what its end means: a
   * verdict, a temporary failure (wait and try the same again), a resumed start that fell back to a new conversation
   * (try again fresh at once), or no verdict (an attempt, which the rules count). What the end means is decided once,
   * and each act is written down as done, so a stop of the server in the middle neither records a call twice nor reads
   * its own acts as the team's verdict.
   */
  async function finish(id, runId) {
    const data = await load(id);
    const running = data.running[runId];
    if (!running) return;
    const board = await boards.readBoard(id);
    if (!board) {
      delete data.running[runId];
      return;
    }
    running.done ??= [];
    const once = async (key, action, failure) => {
      if (running.done.includes(key)) return;
      const answer = await act(id, action);
      if (answer.refusal) log(`the board ${board.name} ${failure}: ${answer.refusal}`);
      running.done.push(key);
      await save(id);
    };
    const run = await runs.findRun(running.run);
    let state = await boards.readState(id);
    const record = (await runs.readBoardRuns(id)).find((item) => item.id === running.run);
    const worked = running.ticket ? ticketIn(state, running.ticket) : null;
    if (running.verdict === undefined) {
      // A call that handed over a ticket other than its own gave a verdict: no attempt is counted for it.
      running.verdict = gaveVerdict(state, running);
      await save(id);
    }
    const verdict = running.verdict;
    // A temporary failure and a fall back to a new conversation are tried again, counting no attempt; a fall back
    // saves no context.
    const failures = { call: `could not record the call of ${running.run}`, snapshot: (action) => `could not save ${running.actor}'s context on ${action.ticket}`, attempt: `could not count an attempt of ${running.actor}` };
    const ends = endActs(state, running, { verdict, session: running.stopping === "fresh" ? null : leadSession(run), start: run?.board?.start ?? running.start, attempt: running.stopping !== "temporary" && running.stopping !== "fresh", tokens: record?.tokens ?? null, cost: record?.cost ?? null });
    for (const { key, action } of ends) await once(key, action, typeof failures[action.type] === "function" ? failures[action.type](action) : failures[action.type]);
    // A temporary failure is the team's: its items wait, the doubling count kept with it, and only its own next end
    // with a verdict or an attempt starts the count again. Other teams' calls go on meanwhile.
    if (verdict) delete data.waits[running.actor];
    else if (running.stopping === "temporary") {
      if (running.ticket) data.skip.push(keyOf(running.ticket, running.arrival));
      const failures = (data.waits[running.actor]?.failures ?? 0) + 1;
      data.waits[running.actor] = { failures, reason: running.reason, until: new Date(clock.now() + waitAfter(failures)).toISOString() };
    } else if (running.stopping === "fresh") {
      if (running.ticket) {
        data.skip.push(keyOf(running.ticket, running.arrival));
        data.fresh.push(`${keyOf(running.ticket, running.arrival)}@${running.actor}`);
      }
    } else delete data.waits[running.actor];
    // What a call that may not commit changed in its work folder is undone; a folder made for this call is closed.
    const tidy = async (key, work) => {
      if (running.done.includes(key)) return;
      live();
      await work();
      running.done.push(key);
      await save(id);
    };
    // A folder the call's verdict closed (an approval merged its ticket, say) is gone: there is nothing to undo or say.
    const gone = typeof running.restore === "boolean" && !running.closeAfter && workspaces.exists ? !(await workspaces.exists(running.folder)) : false;
    if (running.closeAfter && !folderProblem(board)) {
      await tidy("close", () => closeWork(id, board, running.closeAfter, { keepBranch: true }));
    } else if (running.restore === true && !gone) {
      await tidy("restore", async () => {
        const undone = await workspaces.discard(running.folder);
        if (undone.error) log(`the board ${board.name} could not undo what ${running.run} left in ${running.folder}: ${undone.error}`);
        else if (undone.discarded.count) log(`the board ${board.name} undid what ${running.run} left in ${running.folder}: ${undone.discarded.files.join(", ")}`);
      });
    } else if (running.restore === false && !gone) log(`the board ${board.name}: ${PUMP_TEXT.notClean(running.folder, running.run)}`);
    // Calls no longer in the queue's way are forgotten.
    state = await boards.readState(id);
    const current = new Set(state.tickets.map((ticket) => keyOf(ticket.id, ticket.arrival)));
    data.skip = data.skip.filter((key) => current.has(key));
    data.fresh = data.fresh.filter((key) => current.has(key.slice(0, key.lastIndexOf("@"))));
    delete data.running[runId];
    await save(id);
    arm(id);
  }

  // A board's events.

  /**
   * A ticket's work folder closed: what it held uncommitted is discarded, never committed, and said on the ticket as
   * a system note when there was any.
   */
  async function closeWork(id, board, ticketId, { keepBranch }) {
    live();
    const closed = await workspaces.close(board.source.folder, { boardId: id, ticketId, keepBranch });
    if (closed.error) return log(`the board ${board.name} could not close the work of ${ticketId}: ${closed.error}`);
    if (!closed.discarded?.count) return;
    const noted = await act(id, { type: "merge-held", ticket: ticketId, note: PUMP_TEXT.discarded(workspaces.workFolder(id, ticketId), closed.discarded) });
    if (noted.refusal) log(`the board ${board.name}: ${noted.refusal}`);
  }

  /** A ticket's worktree closed when it is merged or cancelled (a cancelled ticket's branch too). */
  async function closeTicket(id, board, state, ticketId, cancelled) {
    const ticket = ticketIn(state, ticketId);
    if (!ticket || !(WORK_TYPES.includes(ticket.type) || ticket.type === "merge" || (cancelled && ticket.branch))) return;
    await closeWork(id, board, ticketId, { keepBranch: !cancelled });
  }

  /**
   * A ticket other than its own that a call in progress handed over, written down on the call (`handedBy`) for its
   * end to save the team's context on (`savedOn`). Answers whether anything was written down.
   */
  function handedOver(data, events) {
    const running = callsOf(data).find((call) => call.actor === events[0]?.actor);
    const ticket = running ? handedBy(running, events) : null;
    if (!ticket) return false;
    running.handed.push(ticket);
    return true;
  }

  /** What follows a board's events: a pause or resume noted, and the work of a ticket merged or cancelled closed. Merges are the pass's. */
  async function onBoard(id, events) {
    const board = await boards.readBoard(id);
    if (!board) return;
    const data = await load(id);
    if (handedOver(data, events)) await save(id);
    for (const event of events) {
      if (event.type === "resumed") {
        // Started again: the next look tries at once, whatever wait was in place.
        data.problem = null;
        data.waiting = null;
        data.waits = {};
        await save(id);
        arm(id);
      }
      if (event.type === "paused" || event.type === "resumed") mem(id).paused = event.type === "paused";
      if (folderProblem(board)) continue;
      if (event.type === "moved" && ["merged", "cancelled", "done"].includes(roleOf(event.to))) {
        const state = await boards.readState(id);
        const ticket = ticketIn(state, event.ticket);
        if (roleOf(event.to) !== "done" || ticket?.type === "merge") await closeTicket(id, board, state, event.ticket, roleOf(event.to) === "cancelled");
      }
    }
  }

  const clearTimers = (m) => {
    if (m.timer) clock.clearTimeout(m.timer);
    if (m.retry) clock.clearTimeout(m.retry);
    if (m.held) clock.clearTimeout(m.held);
    if (m.blocked) clock.clearTimeout(m.blocked);
    m.timer = null;
    m.retry = null;
    m.held = null;
    m.blocked = null;
  };

  /** A deleted board: its runs stopped, its timers cleared, its memory forgotten. */
  async function onDeleted(id) {
    const m = mem(id);
    clearTimers(m);
    const calls = callsOf(m.data ?? emptyData());
    memory.delete(id);
    for (const running of calls) await Promise.resolve(runs.stop(running.run)).catch((error) => log(`could not stop the run of the deleted board ${id}.`, error));
  }

  /**
   * Pick a board up from what is stored: its run in progress, its wait, and, in a directory it has worked in, the
   * worktrees of tickets no longer open swept (a close the server did not get to before it stopped); the pass that
   * follows does the merges it owes.
   */
  async function resumeBoard(id) {
    const data = await load(id);
    const state = await boards.readState(id).catch(() => null);
    mem(id).paused = Boolean(state?.paused);
    await rejudge(id);
    arm(id);
    const board = await boards.readBoard(id);
    if (!state || !board || folderProblem(board) || data.prepared?.folder !== board.source.folder) return;
    // A ticket in Done whose branch is still to be merged keeps its worktree until its merge closes it.
    const owesMerge = (ticket) => roleOf(ticket.column) === "done" && Boolean(ticket.branch) && ticket.type !== "merge";
    const open = state.tickets.filter((ticket) => !isClosed(ticket) || owesMerge(ticket)).map((ticket) => ticket.id);
    live();
    const swept = await workspaces.sweep(board.source.folder, { boardId: id, openTickets: open }).catch((error) => ({ errors: [{ error: error.message }] }));
    for (const error of swept.errors ?? []) log(`the board ${board.name} could not sweep the work of ${error.ticketId ?? "a ticket"}: ${error.error}`);
    // What a swept folder held uncommitted is said on its ticket, as a close says it.
    for (const [ticketId, discarded] of Object.entries(swept.discarded ?? {})) {
      if (!ticketIn(state, ticketId)) continue;
      const noted = await act(id, { type: "merge-held", ticket: ticketId, note: PUMP_TEXT.discarded(workspaces.workFolder(id, ticketId), discarded) });
      if (noted.refusal) log(`the board ${board.name}: ${noted.refusal}`);
    }
  }

  /** The first merge the person's changes hold, as the status says it, or null. */
  const heldProblem = (data) => {
    const [ticket, reason] = Object.entries(data.held ?? {})[0] ?? [];
    return ticket ? PUMP_TEXT.mergeHeldStatus(ticket, reason) : null;
  };

  /** Every board's queue and setups, for a stop or a reset to wait on. */
  const drain = () => Promise.all([...memory.values()].flatMap((m) => [m.chain, ...m.setups]));

  return {
    /** Listen to boards and runs, and pick every board up from its stored state. */
    async start() {
      if (!stopped) return;
      stopped = false;
      unsubscribe.push(boards.on((id, events) => {
        // A pause stops a setup under way at once: it may hold the board's queue for minutes.
        if (events.some((event) => event.type === "paused" || event.type === "deleted")) stopSetup(memory.get(id));
        if (events.some((event) => event.type === "deleted")) {
          chain(id, () => onDeleted(id));
          return;
        }
        chain(id, () => onBoard(id, events));
        kick(id);
      }));
      unsubscribe.push(runs.onChange((change) => {
        const id = change.run?.board?.id;
        if (!id) return;
        chain(id, () => onRun(change));
        kick(id);
      }));
      for (const board of await boards.readBoards()) {
        chain(board.id, () => resumeBoard(board.id));
        kick(board.id);
      }
    },
    /**
     * Stop listening, clear the timers, and wait for what the boards were doing; a task under way does nothing more
     * (no act, launch, git, or write). Runs in progress go on, and a new pump picks them up.
     */
    async stop() {
      stopped = true;
      generation += 1;
      for (const off of unsubscribe.splice(0)) off();
      for (const m of memory.values()) {
        clearTimers(m);
        stopSetup(m);
      }
      await drain();
    },
    /**
     * Forget every board, as a reset of the home folder does: timers cleared, a task under way dropped, nothing
     * remembered; still listening. Answers once the tasks under way have ended.
     */
    async reset() {
      generation += 1;
      for (const m of memory.values()) {
        clearTimers(m);
        stopSetup(m);
      }
      const draining = drain();
      memory.clear();
      await draining;
      memory.clear();
      halted = false;
    },
    /**
     * Halt the pump at once, as a reset does before it closes the work folders: a new generation, the timers cleared,
     * every setup stopped, and until the next `reset` ends no task runs or goes on and no change is looked at.
     */
    halt() {
      halted = true;
      generation += 1;
      for (const m of memory.values()) {
        clearTimers(m);
        stopSetup(m);
      }
    },
    /**
     * Every board's work folders closed, as a reset of the home folder needs before it deletes them: each is a linked
     * worktree of the board's directory, whose record there would otherwise stay and refuse the next checkout of its
     * branch. What they held uncommitted is discarded. Boards that never made a work folder are left alone. Answers
     * once every board is done; a board whose folders could not be closed is logged. Called after `halt`, it first lets
     * the workspaces' calls under way end, so that a folder one was making is closed too.
     */
    async closeAllWork() {
      while (busy.size) await Promise.all([...busy]);
      for (const board of await boards.readBoards()) {
        if (folderProblem(board)) continue;
        const work = dirname(workspaces.workFolder(board.id, "T-0"));
        if (!(await stat(work).then((found) => found.isDirectory(), () => false))) continue;
        const swept = await workspaces.sweep(board.source.folder, { boardId: board.id, openTickets: [] }).catch((error) => ({ errors: [{ error: error.message }] }));
        if (swept.error) log(`resetting: the board ${board.name} could not close its work folders: ${swept.error}`);
        for (const error of swept.errors ?? []) log(`resetting: the board ${board.name} could not close the work of ${error.ticketId ?? "a ticket"}: ${error.error}`);
      }
    },
    kick,
    settle,
    /**
     * What the board's pump is doing: `{ running: [{run, ticket, actor, since}], waiting: {reason, until} | null,
     * paused, problem, blocked: [{ticket, reason}], setup: [{ticket, folder, since}] }`, `running` the calls in
     * progress in the order they began, `problem` a sentence or `{ message, ask, folder }` (`halt`), `blocked` the
     * items its last look passed over because their place could not
     * be made (git refused it, or its setup failed), `setup` the work folders whose setup command runs now, each holding
     * a slot. Given the board, a board with no directory has that for its problem.
     */
    status(id, board = null) {
      const m = memory.get(id);
      const data = m?.data ?? emptyData();
      // The board's own wait, else the one that ends first of the teams that wait after a temporary failure.
      const first = waitsOf(data).sort((a, b) => (a === data.waiting ? -1 : b === data.waiting ? 1 : Date.parse(a.until) - Date.parse(b.until)))[0];
      const waiting = first ? { reason: first.reason, until: first.until } : null;
      return {
        running: callsOf(data).sort((a, b) => String(a.since).localeCompare(String(b.since))).map((running) => ({ run: running.run, ticket: running.ticket, actor: running.actor, since: running.since })),
        waiting,
        paused: Boolean(m?.paused),
        problem: data.problem ?? heldProblem(data) ?? (board ? folderProblem(board) : null),
        blocked: (data.blocked ?? []).map((entry) => ({ ticket: entry.ticket, reason: entry.reason })),
        setup: [...(m?.starting.values() ?? [])].map((starting) => ({ ticket: starting.ticket, folder: starting.folder, since: starting.since })),
      };
    },
    /**
     * What a run left uncommitted in its work folder, for the board's tools (`ticket_finish` refuses to advance while
     * something is): `{ files, count, halfway }` from the workspaces for a call of the board's in progress when its team
     * may commit and works in a work folder; nothing for any other run.
     */
    async uncommitted(run) {
      const id = run?.board?.id;
      const running = id ? memory.get(id)?.data?.running?.[run.id] : null;
      if (!running || !running.commits || !inWork(id, running.folder)) return { ...NOTHING, files: [], halfway: [] };
      const found = await workspaces.uncommitted(running.folder);
      return found.error ? { ...NOTHING, files: [], halfway: [] } : found;
    },
    /**
     * The boards API's `beforeDelete`: a board with a run in progress is not deleted; its worktrees are closed first.
     * Queued behind what the board is doing, so a launch being prepared ends first (and its run refuses the deletion);
     * once it lets the deletion through, nothing new starts on the board.
     */
    beforeDelete(board) {
      // A setup under way would hold the deletion for minutes: it is stopped, its call is not launched, and the looks
      // queued before the deletion start nothing until it is decided.
      const m = mem(board.id);
      stopSetup(m);
      m.asked += 1;
      const decided = () => {
        m.asked -= 1;
      };
      return queue(board.id, async () => {
        const data = await load(board.id);
        const active = (await runs.readBoardRuns(board.id)).some((record) => record.active);
        if (callsOf(data).length || active) throw Object.assign(new Error(PUMP_TEXT.running(board.name)), { quiet: true });
        mem(board.id).deleting = clock.now();
        if (folderProblem(board)) return;
        live();
        const swept = await workspaces.sweep(board.source.folder, { boardId: board.id, openTickets: [] }).catch((error) => ({ errors: [{ error: error.message }] }));
        for (const error of swept.errors ?? []) log(`deleting the board ${board.name}: ${error.error}`);
      }).finally(decided);
    },
  };
}
