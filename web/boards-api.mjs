// Kanban boards: where their definitions, tickets, and history are kept, the routes the interface uses, and `act`,
// the one function every change to a board's tickets goes through, the person's and the agents' alike. The rules are
// web/public/board.js (`normalizeBoard`, `apply`, `allowedActions`); this module calls them and keeps what they answer.
//
// Storage, in the LittleWhale home folder:
//   boards.json                        {boards: [definition]}: the user's boards. Predefined ones come from
//                                      boards/littlewhale/**.json (`readBuiltins("boards")`), read-only
//   board-options.json                 {boards: {<id>: {settings, source, workflows}}}: what the user changed of a
//                                      predefined board, merged over its definition when it is read
//   boards/<id>/state.json             every ticket's machine fields, the counters, `paused`, `seq` (the number of the
//                                      last transition), and `owed` (that transition's events, whose texts the files
//                                      below may not hold yet). Written whole and atomically: one write, one transition
//   boards/<id>/tickets/<ticket>.json  {id, description, notes, calls, seq}: the ticket's text, built from the events;
//                                      `seq` is the last transition written into it
//   boards/<id>/events.jsonl           every event, one line each, with its transition's `seq`. A record, not the truth
//
// A crash between the state's write and the texts' leaves the state right: the transition happened. Its texts are
// still in the state's `owed`: readers lay them over the files, and the next change of the board (or a pause) first
// writes the ones missing, skipping a ticket file whose `seq` already has them and the events the log already holds
// (counted by the transition's `seq`). A stored file that does not parse is never written over: the change that would
// write it is refused. See web/README.md, "Boards".
//
//   GET    /api/boards                      {boards}: predefined first, each with `summary` {tickets, columns, paused}
//   POST   /api/boards                      a new board from a definition, or from {copyOf, name?}
//   GET    /api/boards/<id>                 the board
//   PUT    /api/boards/<id>                 replace a user's board's definition (403 for a predefined one; 409 when it
//                                           strands tickets: see `strandedBy`)
//   DELETE /api/boards/<id>                 remove a user's board and its folder, after `beforeDelete` (403 for a
//                                           predefined one; 409 when `beforeDelete` refuses)
//   PUT    /api/boards/<id>/settings        {settings?, source?, workflows?: {<actor id>: <workflow id>}}
//   GET    /api/boards/<id>/tickets         {state, signature, pump}; ?signature=<s> answers {unchanged: true} when
//                                           equal. `pump` is what the board's pump is doing (`pumpStatus`)
//   GET    /api/boards/<id>/tickets/<t>     {ticket, allowed}: machine fields and text, and the person's actions
//   POST   /api/boards/<id>/actions         the person's action: {action, ticket?, revision?, ...}
//   POST   /api/boards/<id>/pause|resume    {paused}
//   POST   /api/boards/<id>/directory       {make: true}: make the board's directory, a folder with files, a git
//                                           repository, the person having said yes: {made: true}, or 409 {refusal}
//   POST   /api/boards/directory            {folder}: what the folder is, changing nothing, before it is given to a
//                                           board (a new one has no id yet): the workspaces' `inspect`, `{kind, count?,
//                                           more?, entries?, message?}`, `message` the sentence when git is missing
import { createHash, randomUUID } from "node:crypto";
import { appendFile, open, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { resolvePlace } from "../engine/features/pull-requests/settings.mjs";
import { ACTIONS, CLOSED, LIMITS, allowedActions, emptyState, apply, normalizeBoard, roleOf } from "./public/board.js";

const UUID = /^[a-f0-9-]{36}$/;
/** A ticket id as the rules make it (`T-<n>`): the only shape that becomes a file name. */
export const TICKET_ID = /^T-[1-9][0-9]{0,8}$/;
const BOARD_ROUTE = /^\/api\/boards\/([a-f0-9-]{36})(?:\/(settings|tickets|actions|pause|resume|directory))?$/;
const TICKET_ROUTE = /^\/api\/boards\/([a-f0-9-]{36})\/tickets\/([^/]{1,40})$/;
export const BOARD_BODY_LIMITS = { definition: 256 * 1024, settings: 16 * 1024, action: 64 * 1024 };
/** At most this many tickets answer a search, and this many closed tickets are read for one. */
export const SEARCH_LIMITS = { results: 10, scanned: 500, words: 10, word: 100, excerpt: 500, notes: 5 };
/** The action fields the person's requests may carry; the actor and the time are the server's. */
const ACTION_FIELDS = ["ticket", "revision", "column", "note", "kind", "title", "description", "ticketType", "parent", "dependsOn"];
/** The events whose text goes to a ticket's file. */
const TEXT_EVENTS = ["created", "note", "call"];
/** The events a pause or resume appends, with the `seq` of the transition before them. */
const PAUSE_EVENTS = ["paused", "resumed"];
/** The bytes of the events log read to find its last transition. */
const TAIL = 512 * 1024;

/** A stored file that does not parse: what would be written over it is refused instead. */
export class UnreadableFile extends Error {
  constructor(file) {
    super(`${file} does not read as JSON, so LittleWhale leaves it as it is: repair or remove it.`);
    this.name = "UnreadableFile";
    this.file = file;
  }
}

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const problemsError = (problems) => ({ error: problems.join(" "), problems });

/**
 * The boards API. `readPredefined` answers the predefined boards (`readBuiltins("boards")`); `readWorkflowIds` the
 * ids of the workflows a team may run, to check a definition or settings the user sends; `beforeDelete(board)` is
 * awaited before a board is removed, outside `serialize` (a throw refuses the deletion); `pumpStatus(id)` what the
 * board's pump is doing (board-pump.mjs `status(id, board)`), given with its tickets; `inspect(folder)` what a folder
 * is (board-workspaces.mjs `inspect`); `makeRepository(board)` makes the board's directory, a folder with files, a git
 * repository, answering `{ refusal }` when it cannot; `now` the time of an act.
 * Answers the route handler, which also carries the functions other modules call: `act`, `readBoards`, `readBoard`,
 * `readState`, `readTicket`, `searchTickets`, `pause`, `resume`, and `on` (or `onAct`).
 */
export function boardsApi({ home, readJson, json, writeState, serialize, readPredefined = async () => [], readWorkflowIds = async () => null, beforeDelete = async () => {}, pumpStatus = () => null, inspect = async () => ({ error: "Folders cannot be inspected here." }), makeRepository = async () => ({ refusal: "The board cannot make a repository here." }), now = () => new Date().toISOString(), sourceRoot = resolvePlace("<source>", { home }, home) }) {
  const files = { boards: join(home, "boards.json"), options: join(home, "board-options.json") };
  const folderOf = (id) => join(home, "boards", id);
  const stateFile = (id) => join(folderOf(id), "state.json");
  const ticketFile = (id, ticket) => join(folderOf(id), "tickets", `${ticket}.json`);
  const eventsFile = (id) => join(folderOf(id), "events.jsonl");
  const listeners = new Set();

  /**
   * A stored JSON file, or null when there is none. One that does not parse throws `UnreadableFile` when `strict`
   * (before a write, which would put a value over it and lose what it held) and reads as null otherwise.
   */
  async function readStored(file, { strict = false } = {}) {
    let text;
    try {
      text = await readFile(file, "utf8");
    } catch (error) {
      if (error.code === "ENOENT") return null;
      throw error;
    }
    try {
      return JSON.parse(text);
    } catch {
      const error = new UnreadableFile(file);
      if (strict) throw error;
      console.error(`LittleWhale: ${error.message}`);
      return null;
    }
  }

  // Definitions.

  /** The user's boards as stored, unchecked: what a write of boards.json starts from, so nothing in it is lost. */
  async function readOwnStored({ strict = false } = {}) {
    const stored = await readStored(files.boards, { strict });
    if (stored === null) return [];
    if (!Array.isArray(stored?.boards)) {
      if (strict) throw new UnreadableFile(files.boards);
      return [];
    }
    return stored.boards;
  }

  /** The user's boards, each checked by the rules; one that no longer passes is not shown, but stays stored. */
  async function readOwn() {
    return (await readOwnStored()).flatMap((value) => {
      const { board } = normalizeBoard(value);
      return board && UUID.test(board.id ?? "") ? [board] : [];
    });
  }

  async function readOptions({ strict = false } = {}) {
    const stored = await readStored(files.options, { strict });
    if (stored !== null && !isObject(stored?.boards) && strict) throw new UnreadableFile(files.options);
    return isObject(stored?.boards) ? stored.boards : {};
  }

  /** A board with options laid over it: settings, source, and the workflow of each team. */
  function withOptions(board, options) {
    if (!isObject(options)) return board;
    const workflows = isObject(options.workflows) ? options.workflows : {};
    return {
      ...board,
      settings: { ...board.settings, ...(isObject(options.settings) ? options.settings : {}) },
      source: { ...board.source, ...(isObject(options.source) ? options.source : {}) },
      actors: board.actors.map((actor) => (actor.kind === "team" && typeof workflows[actor.id] === "string" ? { ...actor, workflowId: workflows[actor.id] } : actor)),
    };
  }

  /** The predefined boards, each `{definition, board}`: the definition as read, and the board with the user's options. */
  async function readBuiltinEntries() {
    const options = await readOptions();
    return (await readPredefined()).flatMap((value) => {
      const { board } = normalizeBoard(value);
      if (!board || !UUID.test(board.id ?? "")) return [];
      // Options that no longer fit the definition are passed over, not the board.
      const merged = normalizeBoard(withOptions(board, options[board.id])).board ?? board;
      return [{ definition: board, board: { ...merged, builtin: true, folder: value.folder } }];
    });
  }

  /**
   * A board as it is used: a directory given as `<source>` (the Self-Improvement board's, and its copies') is the
   * folder LittleWhale's server runs from. What is stored keeps the placeholder.
   */
  const inPlace = (board) => (board.source?.folder === "<source>" ? { ...board, source: { ...board.source, folder: sourceRoot } } : board);

  /** Every board: the predefined ones first, marked `builtin`, then the user's. */
  async function readBoards() {
    return [...(await readBuiltinEntries()).map((entry) => entry.board), ...(await readOwn())].map(inPlace);
  }

  /** One board as it is used, or null. */
  async function readBoard(id) {
    if (typeof id !== "string" || !UUID.test(id)) return null;
    return (await readBoards()).find((board) => board.id === id) ?? null;
  }

  /**
   * Change the user's boards in boards.json: `change` gets the stored list, unchecked, and answers the new one, so a
   * stored board the rules no longer pass is kept as it is. Refused (`UnreadableFile`) while the file does not parse.
   * Inside `serialize` only.
   */
  async function changeOwn(change) {
    await writeState(files.boards, { boards: change(await readOwnStored({ strict: true })) });
  }

  // State and texts.

  /**
   * The state as stored, with `seq` and `owed`; an empty one for a board that has had no change. A state.json that
   * does not parse throws `UnreadableFile`: it is the truth, and is never read as an empty board.
   */
  async function readRaw(id) {
    const stored = await readStored(stateFile(id), { strict: true });
    if (stored !== null && (!isObject(stored) || !Array.isArray(stored.tickets))) throw new UnreadableFile(stateFile(id));
    // A board does nothing until the person starts it: a new one begins paused, and `started` once first resumed. A
    // state stored before `started` existed was running unless it was paused.
    if (!stored) return { ...emptyState(), paused: true, started: false, seq: 0, owed: null };
    return { paused: false, seq: 0, owed: null, ...stored, started: stored.started ?? !stored.paused };
  }

  /** The state other modules see: without what is owed to the texts. */
  const publicState = ({ owed, ...state }) => state;

  /** A board's state, or null when there is no such board. */
  async function readState(id) {
    if (!(await readBoard(id))) return null;
    return publicState(await readRaw(id));
  }

  const emptyText = (ticket) => ({ id: ticket, description: "", notes: [], calls: [], seq: 0 });

  async function readText(id, ticket) {
    const stored = await readStored(ticketFile(id, ticket));
    if (!isObject(stored)) return emptyText(ticket);
    return { ...emptyText(ticket), ...stored, notes: Array.isArray(stored.notes) ? stored.notes : [], calls: Array.isArray(stored.calls) ? stored.calls : [] };
  }

  /** A ticket's text with a transition's events laid over it, unless it already has them. */
  function withEvents(text, owed) {
    if (!owed || text.seq >= owed.seq) return text;
    const next = { ...text, notes: [...text.notes], calls: [...text.calls], seq: owed.seq };
    for (const event of owed.events) {
      if (event.ticket !== text.id) continue;
      if (event.type === "created") next.description = event.description ?? "";
      else if (event.type === "note") next.notes.push(event.note);
      else if (event.type === "call") next.calls.push(event.call);
    }
    return next;
  }

  /**
   * What the end of the events log holds: the `seq` of its last whole line (0 for none), how many whole lines carry
   * `seq` (a transition's events, not a pause's), and whether the last line is torn.
   */
  async function loggedTail(id, seq = 0) {
    let handle;
    try {
      handle = await open(eventsFile(id), "r");
    } catch (error) {
      if (error.code === "ENOENT") return { last: 0, count: 0, torn: false };
      throw error;
    }
    try {
      const { size } = await handle.stat();
      const length = Math.min(size, TAIL);
      const buffer = Buffer.alloc(length);
      await handle.read(buffer, 0, length, size - length);
      const text = buffer.toString("utf8");
      const torn = text.length > 0 && !text.endsWith("\n");
      let last = 0;
      let count = 0;
      for (const line of text.split("\n")) {
        let event;
        try {
          event = JSON.parse(line);
        } catch {
          continue; // a torn or cut line
        }
        if (!Number.isInteger(event?.seq)) continue;
        last = event.seq;
        if (event.seq === seq && !PAUSE_EVENTS.includes(event.type)) count += 1;
      }
      return { last, count, torn };
    } finally {
      await handle.close();
    }
  }

  /** Write what a transition owes: each ticket's text it changed, then its events. Each part only once. */
  async function writeOwed(id, owed) {
    if (!owed) return;
    const tickets = [];
    for (const event of owed.events) if (TEXT_EVENTS.includes(event.type) && !tickets.includes(event.ticket)) tickets.push(event.ticket);
    for (const ticket of tickets) {
      if (!TICKET_ID.test(ticket ?? "")) continue;
      const text = await readText(id, ticket);
      if (text.seq >= owed.seq) continue;
      await writeState(ticketFile(id, ticket), withEvents(text, owed));
    }
    // A transition's events are appended in order, so the log holds the first `count` of them; the rest are owed.
    const logged = await loggedTail(id, owed.seq);
    if (logged.last > owed.seq) return;
    const missing = logged.last === owed.seq ? owed.events.slice(logged.count) : owed.events;
    await appendLines(id, missing.map((event) => ({ seq: owed.seq, ...event })), logged.torn);
  }

  async function appendLines(id, events, torn) {
    if (!events.length) return;
    await appendFile(eventsFile(id), `${torn ? "\n" : ""}${events.map((event) => JSON.stringify(event)).join("\n")}\n`, { mode: 0o600 });
  }

  /** The state, after writing what an earlier transition still owed. Inside `serialize` only. */
  async function loadForChange(id) {
    const raw = await readRaw(id);
    await writeOwed(id, raw.owed);
    return raw;
  }

  /** A ticket's machine fields and its text, or null. */
  async function readTicket(id, ticket) {
    if (typeof ticket !== "string" || !TICKET_ID.test(ticket) || !(await readBoard(id))) return null;
    const raw = await readRaw(id);
    const fields = raw.tickets.find((item) => item.id === ticket);
    if (!fields) return null;
    const { description, notes, calls } = withEvents(await readText(id, ticket), raw.owed);
    return { ...fields, description, notes, calls };
  }

  // The authority.

  function tell(id, events, state) {
    for (const listener of listeners) {
      try {
        Promise.resolve(listener(id, events, state)).catch((error) => console.error("LittleWhale: a board listener failed.", error));
      } catch (error) {
        console.error("LittleWhale: a board listener failed.", error);
      }
    }
  }

  /**
   * Every change to a board's tickets: inside `serialize`, read the state, call the rules' `apply`, write the state,
   * then the texts and the events. Answers `{ state, events }` or `{ refusal }`. `action.at` is the time now when not
   * given. Listeners are told after, outside `serialize`.
   */
  async function act(id, action) {
    const result = await serialize(async () => {
      const board = await readBoard(id);
      if (!board) return { refusal: `There is no board ${id}.` };
      let raw;
      try {
        raw = await loadForChange(id);
      } catch (error) {
        if (!(error instanceof UnreadableFile)) throw error;
        console.error(`LittleWhale: ${error.message}`);
        return { refusal: `${error.message} The board changes no more until it is repaired.` };
      }
      const answer = apply(board, publicState(raw), isObject(action) ? { ...action, at: action.at ?? now() } : action);
      if (answer.refusal) return { refusal: answer.refusal };
      const seq = raw.seq + 1;
      const owed = { seq, events: answer.events };
      await writeState(stateFile(id), { ...answer.state, seq, owed });
      await writeOwed(id, owed);
      return { state: { ...answer.state, seq }, events: answer.events };
    });
    if (result.state) tell(id, result.events, result.state);
    return result;
  }

  /** Pause or resume a board: the pump leaves a paused board alone. Answers the state, or null for no such board. */
  async function setPaused(id, paused) {
    const result = await serialize(async () => {
      if (!(await readBoard(id))) return null;
      const raw = await loadForChange(id);
      const next = { ...raw, paused, started: raw.started || !paused };
      await writeState(stateFile(id), next);
      const event = { type: paused ? "paused" : "resumed", at: now(), actor: "human", ticket: null };
      await appendLines(id, [{ seq: raw.seq, ...event }], (await loggedTail(id)).torn);
      return { state: publicState(next), events: [event] };
    });
    if (!result) return null;
    tell(id, result.events, result.state);
    return result.state;
  }

  /**
   * Closed tickets (Done, Merged, Cancelled) whose title, description, and notes hold every word, newest first: at
   * most `limit` (10), from the latest `SEARCH_LIMITS.scanned` closed tickets. Each `{ id, type, title, column,
   * description, notes }`, cut to an excerpt, with its last notes.
   */
  async function searchTickets(id, words, { limit = SEARCH_LIMITS.results } = {}) {
    const list = (Array.isArray(words) ? words : String(words ?? "").split(/\s+/))
      .filter((word) => typeof word === "string" && word.trim())
      .slice(0, SEARCH_LIMITS.words)
      .map((word) => word.trim().toLowerCase().slice(0, SEARCH_LIMITS.word));
    if (!list.length || !(await readBoard(id))) return [];
    const raw = await readRaw(id);
    const closed = raw.tickets.filter((ticket) => CLOSED.includes(roleOf(ticket.column))).sort((a, b) => b.arrival - a.arrival).slice(0, SEARCH_LIMITS.scanned);
    const found = [];
    const max = Math.max(1, Math.min(limit, SEARCH_LIMITS.results));
    for (const ticket of closed) {
      if (found.length >= max) break;
      if (!TICKET_ID.test(ticket.id)) continue;
      const text = withEvents(await readText(id, ticket.id), raw.owed);
      const haystack = [ticket.title, text.description, ...text.notes.map((note) => note?.text ?? "")].join("\n").toLowerCase();
      if (!list.every((word) => haystack.includes(word))) continue;
      const cut = (value) => (value.length > SEARCH_LIMITS.excerpt ? `${value.slice(0, SEARCH_LIMITS.excerpt)}…` : value);
      found.push({
        id: ticket.id, type: ticket.type, title: ticket.title, column: ticket.column, description: cut(text.description),
        notes: text.notes.slice(-SEARCH_LIMITS.notes).map((note) => ({ at: note.at, actor: note.actor, kind: note.kind, text: cut(String(note.text ?? "")) })),
      });
    }
    return found;
  }

  /** Listen to every successful change: `listener(boardId, events, state)`. Answers a function that stops it. */
  function on(listener) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }

  // Routes.

  /** What a definition the user sends needs: the workflows a team may run, when the server knows them. */
  async function known() {
    const workflowIds = await readWorkflowIds();
    return workflowIds ? { workflowIds } : {};
  }

  /**
   * The signature of what a view of the board shows: it changes with every transition, a pause, the definition, or
   * what its pump is doing.
   */
  const signatureOf = (board, state, pump) => `${state.seq}.${state.paused ? "p" : "r"}.${createHash("sha1").update(JSON.stringify([board, pump])).digest("hex").slice(0, 12)}`;

  function summaryOf(state) {
    const columns = {};
    for (const ticket of state.tickets) columns[ticket.column] = (columns[ticket.column] ?? 0) + 1;
    return { tickets: state.tickets.length, columns, paused: state.paused, started: state.started };
  }

  /** Only the fields that differ from the definition's: what the user changed of a predefined board. */
  function optionsOf(definition, board) {
    const changed = (from, to) => Object.fromEntries(Object.entries(to).filter(([key, value]) => JSON.stringify(from[key]) !== JSON.stringify(value)));
    const workflows = {};
    for (const actor of board.actors) {
      const original = definition.actors.find((item) => item.id === actor.id);
      if (actor.kind === "team" && original && original.workflowId !== actor.workflowId) workflows[actor.id] = actor.workflowId;
    }
    return { settings: changed(definition.settings, board.settings), source: changed(definition.source, board.source), workflows };
  }

  /**
   * What a new definition would leave behind: tickets in columns it removes, and open tickets whose type, assignee,
   * creator, or saved context (`snapshots`) it removes. An actor is kept when the new definition has its id with the
   * same kind. Answers the sentences, none when nothing is stranded.
   */
  function strandedBy(current, next, tickets) {
    const columns = new Set(next.columns.map((column) => column.id));
    const types = new Set(next.types);
    const kinds = new Map(next.actors.map((actor) => [actor.id, actor.kind]));
    const kept = (actorId) => actorId === null || actorId === undefined || kinds.get(actorId) === current.actors.find((actor) => actor.id === actorId)?.kind;
    const problems = [];
    const inColumns = tickets.filter((ticket) => !columns.has(ticket.column));
    if (inColumns.length) problems.push(`Tickets ${inColumns.map((ticket) => ticket.id).join(", ")} are in columns this definition removes. Move them first.`);
    const open = tickets.filter((ticket) => !CLOSED.includes(roleOf(ticket.column)));
    const ofType = open.filter((ticket) => !types.has(ticket.type));
    if (ofType.length) problems.push(`Open tickets ${ofType.map((ticket) => `${ticket.id} (${ticket.type})`).join(", ")} are of types this definition removes. Close them first.`);
    const withActor = open.flatMap((ticket) => {
      const gone = [...new Set([ticket.assignee, ticket.creator, ...Object.keys(ticket.snapshots ?? {})].filter((actorId) => !kept(actorId)))];
      return gone.length ? [`${ticket.id} (${gone.join(", ")})`] : [];
    });
    if (withActor.length) problems.push(`Open tickets ${withActor.join(", ")} are assigned to, created by, or saved for actors this definition removes or changes. Close them first.`);
    return problems;
  }

  async function addBoard(body) {
    if (!isObject(body)) return { status: 400, ...problemsError(["Send a board's definition, or {\"copyOf\": \"<board id>\"}."]) };
    let checked;
    if (body.copyOf !== undefined) {
      const original = await readBoard(body.copyOf);
      if (!original) return { status: 404, error: "No such board to copy." };
      const { builtin, folder, ...copy } = original;
      const name = typeof body.name === "string" && body.name.trim() ? body.name : `${original.name} (copy)`.slice(0, 80);
      checked = normalizeBoard({ ...copy, id: null, name });
    } else {
      checked = normalizeBoard({ ...body, id: null }, await known());
    }
    if (!checked.board) return { status: 400, ...problemsError(checked.problems) };
    const saved = { ...checked.board, id: randomUUID() };
    await serialize(async () => changeOwn((stored) => [...stored, saved]));
    return { status: 201, board: saved };
  }

  async function replaceBoard(id, body) {
    const checked = normalizeBoard(isObject(body) ? { ...body, id } : body, await known());
    if (!checked.board) return { status: 400, ...problemsError(checked.problems) };
    return serialize(async () => {
      const current = (await readOwn()).find((board) => board.id === id);
      if (!current) return { status: 404, error: "No such board." };
      const problems = strandedBy(current, checked.board, (await readRaw(id)).tickets);
      if (problems.length) return { status: 409, ...problemsError(problems) };
      await changeOwn((stored) => stored.map((board) => (board?.id === id ? checked.board : board)));
      return { status: 200, board: checked.board };
    });
  }

  /**
   * Remove a user's board: `beforeDelete(board)` first, outside `serialize` since it may run git (the workspaces' sweep,
   * the pump's stop); when it throws, nothing is removed and its message is the answer. Then the definition and the
   * folder, and listeners hear `deleted` with a null state.
   */
  async function deleteBoard(id) {
    const board = (await readOwn()).find((item) => item.id === id);
    if (!board) return { status: 404, error: "No such board." };
    try {
      await beforeDelete(board);
    } catch (error) {
      return { status: 409, error: error.message };
    }
    const result = await serialize(async () => {
      if (!(await readOwn()).some((item) => item.id === id)) return { status: 404, error: "No such board." };
      await changeOwn((stored) => stored.filter((item) => item?.id !== id));
      await rm(folderOf(id), { recursive: true, force: true });
      return { status: 200, deleted: id };
    });
    if (result.status === 200) tell(id, [{ type: "deleted", at: now(), actor: "human", ticket: null }], null);
    return result;
  }

  /** Settings, source, and each team's workflow: in the definition of a user's board, in board-options.json for a predefined one. */
  async function changeSettings(id, body) {
    const allowed = ["settings", "source", "workflows"];
    if (!isObject(body) || Object.keys(body).some((key) => !allowed.includes(key)) || !allowed.every((key) => body[key] === undefined || isObject(body[key]))) {
      return { status: 400, ...problemsError(['Send {"settings": {...}, "source": {...}, "workflows": {"<actor id>": "<workflow id>"}}, each optional.']) };
    }
    const knownIds = await known();
    // The board is read inside `serialize`, so a definition changed meanwhile is the one the settings go over.
    return serialize(async () => {
      const entry = (await readBuiltinEntries()).find((item) => item.board.id === id);
      const board = entry?.board ?? (await readOwn()).find((item) => item.id === id);
      if (!board) return { status: 404, error: "No such board." };
      const { builtin, folder, ...current } = board;
      const checked = normalizeBoard(withOptions(current, body), knownIds);
      if (!checked.board) return { status: 400, ...problemsError(checked.problems) };
      if (builtin) {
        const options = await readOptions({ strict: true });
        options[id] = optionsOf(entry.definition, checked.board);
        await writeState(files.options, { boards: options });
        return { status: 200, board: { ...checked.board, builtin: true, folder } };
      }
      await changeOwn((stored) => stored.map((item) => (item?.id === id ? checked.board : item)));
      return { status: 200, board: checked.board };
    });
  }

  /** The person's action: the actor is the board's human, and an action on a ticket needs the revision it saw. */
  async function personAction(id, body) {
    if (!isObject(body) || typeof body.action !== "string" || !ACTIONS.includes(body.action)) {
      return { status: 400, error: `Send {"action", "ticket", "revision", ...}, where action is one of: ${ACTIONS.join(", ")}.` };
    }
    const board = await readBoard(id);
    if (!board) return { status: 404, error: "No such board." };
    if (body.action !== "create" && !Number.isInteger(body.revision)) return { status: 400, error: "An action on a ticket carries the ticket's revision as you read it." };
    const action = { type: body.action, actor: board.actors.find((actor) => actor.kind === "human").id };
    for (const field of ACTION_FIELDS) if (body[field] !== undefined) action[field] = body[field];
    const result = await act(id, action);
    if (!result.refusal) return { status: 200, state: result.state, events: result.events };
    const ticket = typeof action.ticket === "string" ? await readTicket(id, action.ticket) : null;
    return { status: 409, refusal: result.refusal, ...(ticket ? { ticket } : {}) };
  }

  const answer = (res, { status, board, ...rest }) => json(res, status, board ?? rest);

  /** The routes; a stored file that does not parse is answered 500 with the sentence that names it. */
  async function handle(req, res, path) {
    try {
      return await route(req, res, path);
    } catch (error) {
      if (!(error instanceof UnreadableFile)) throw error;
      console.error(`LittleWhale: ${error.message}`);
      json(res, 500, { error: error.message });
      return true;
    }
  }

  async function route(req, res, path) {
    if (path === "/api/boards") {
      if (req.method === "GET") {
        const boards = await readBoards();
        const listed = [];
        for (const board of boards) {
          try {
            listed.push({ ...board, summary: summaryOf(await readRaw(board.id)) });
          } catch (error) {
            if (!(error instanceof UnreadableFile)) throw error;
            listed.push({ ...board, summary: { tickets: 0, columns: {}, paused: false, error: error.message } });
          }
        }
        json(res, 200, { boards: listed });
        return true;
      }
      if (req.method === "POST") {
        answer(res, await addBoard(await readJson(req, BOARD_BODY_LIMITS.definition)));
        return true;
      }
      return false;
    }
    if (path === "/api/boards/directory") {
      if (req.method !== "POST") return false;
      const body = await readJson(req, BOARD_BODY_LIMITS.settings);
      const folder = typeof body?.folder === "string" ? body.folder.trim() : "";
      if (!folder || folder.length > LIMITS.folder) json(res, 400, { error: `Send {"folder": "<a folder>"}, of 1 to ${LIMITS.folder} characters.` });
      else {
        const found = await inspect(folder === "<source>" ? sourceRoot : folder);
        json(res, found.error ? 400 : 200, found);
      }
      return true;
    }
    const ticketRoute = TICKET_ROUTE.exec(path);
    if (ticketRoute && req.method === "GET") {
      const [, id, ticketId] = ticketRoute;
      const ticket = await readTicket(id, ticketId);
      if (!ticket) {
        json(res, 404, { error: "No such ticket." });
        return true;
      }
      const board = await readBoard(id);
      const state = publicState(await readRaw(id));
      const human = board.actors.find((actor) => actor.kind === "human");
      json(res, 200, { ticket, allowed: allowedActions(board, state, state.tickets.find((item) => item.id === ticketId), human) });
      return true;
    }
    const route = BOARD_ROUTE.exec(path);
    if (!route) return false;
    const [, id, part] = route;
    const board = await readBoard(id);
    if (!board) {
      json(res, 404, { error: "No such board." });
      return true;
    }
    if (!part) {
      if (req.method === "GET") json(res, 200, board);
      else if ((req.method === "PUT" || req.method === "DELETE") && board.builtin) json(res, 403, { error: "This board comes with LittleWhale and its definition cannot be changed or deleted; duplicate it to make one of your own. Its settings, source, and workflows are yours to change." });
      else if (req.method === "PUT") answer(res, await replaceBoard(id, await readJson(req, BOARD_BODY_LIMITS.definition)));
      else if (req.method === "DELETE") answer(res, await deleteBoard(id));
      else return false;
      return true;
    }
    if (part === "settings" && req.method === "PUT") answer(res, await changeSettings(id, await readJson(req, BOARD_BODY_LIMITS.settings)));
    else if (part === "tickets" && req.method === "GET") {
      const state = publicState(await readRaw(id));
      // What the pump is doing, with the board's own flag: the stored state says whether it is paused.
      const status = pumpStatus(id, board) ?? null;
      const pump = status ? { ...status, paused: Boolean(state.paused) } : null;
      const signature = signatureOf(board, state, pump);
      const seen = new URL(req.url ?? "/", "http://x").searchParams.get("signature");
      json(res, 200, seen === signature ? { unchanged: true, signature } : { state, signature, pump });
    } else if (part === "actions" && req.method === "POST") answer(res, await personAction(id, await readJson(req, BOARD_BODY_LIMITS.action)));
    else if (part === "directory" && req.method === "POST") {
      const body = await readJson(req, BOARD_BODY_LIMITS.settings);
      if (body?.make !== true) json(res, 400, { error: 'Send {"make": true}: the board makes its directory a git repository.' });
      else if (!board.source.folder) json(res, 409, { error: "The board has no directory: give it one in its settings first." });
      else {
        const made = await makeRepository(board);
        if (made.refusal) json(res, 409, { refusal: made.refusal });
        else {
          // A board the pump paused to ask this question goes on; one never started, or paused for anything else, stays.
          const asked = pumpStatus(id, board)?.problem?.ask === "make" && (await readRaw(id)).started;
          if (asked) await setPaused(id, false);
          json(res, 200, { made: true });
        }
      }
    }
    else if ((part === "pause" || part === "resume") && req.method === "POST") {
      const state = await setPaused(id, part === "pause");
      if (state) json(res, 200, { paused: state.paused });
      else json(res, 404, { error: "No such board." });
    } else return false;
    return true;
  }

  Object.assign(handle, { act, readBoards, readBoard, readState, readTicket, searchTickets, pause: (id) => setPaused(id, true), resume: (id) => setPaused(id, false), on, onAct: on });
  return handle;
}
