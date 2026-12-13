// What the Kanban views show, as plain functions the Web tests can check without a DOM: the columns in order, a
// card, a board's summary and status line, the entries of a card's menu, the body each action sends, the teams that
// lack a model, a ticket's links, notes, and calls, and the definition and settings the settings window sends. It
// decides nothing: what the person may do comes from board.js (`allowedActions`, `returnTargets`, `decide`), and the
// server refuses anything else with the rules' sentence. The views (boards.js, board-view.js, ticket-view.js,
// board-settings.js) draw what these functions answer.
import { CLOSED, COLUMN_NAMES, allowedActions, decide, defaultBoard, returnTargets, roleOf, waitsOf } from "./board.js";

/** The roles of the columns that stand apart from the main line: drawn last. */
export const APART = ["feedback", "cancelled"];

/** What a menu or a button says for each action of the person. */
export const ACTION_LABELS = {
  advance: "Advance",
  reject: "Send to Feedback",
  approve: "Approve",
  reopen: "Reopen",
  cancel: "Cancel",
  note: "Add a note",
  "user-approve": "Approve",
  "user-reject": "Reject",
};

/** The actions that come first, as buttons that stand out: the person's decision on a ticket that waits for it. */
const PRIMARY = ["user-approve", "user-reject"];

const NOTE_KINDS = { note: "Note", approval: "Approval", rejection: "Rejection", drift: "Drift", question: "Question", answer: "Answer", reopen: "Reopened", system: "Board" };
const STANDS_OUT = ["drift", "question"];

export const humanOf = (board) => board.actors.find((actor) => actor.kind === "human");
const isClosed = (ticket) => CLOSED.includes(roleOf(ticket.column));

/** An actor's name: "Nobody" for no actor, "The board" for the board's own notes, the id when it is gone. */
export function actorName(board, id) {
  if (!id) return "Nobody";
  if (id === "system") return "The board";
  return board.actors.find((actor) => actor.id === id)?.name ?? id;
}

/** A column's name on this board. */
export const columnName = (board, id) => board.columns.find((column) => column.id === id)?.name ?? COLUMN_NAMES[id] ?? id;

/** The columns in the board's order, with Feedback and Cancelled, which stand apart, last; each with `apart`. */
export function columnsInOrder(board) {
  const main = board.columns.filter((column) => !APART.includes(column.role));
  const apart = APART.map((role) => board.columns.find((column) => column.role === role)).filter(Boolean);
  return [...main.map((column) => ({ ...column, apart: false })), ...apart.map((column) => ({ ...column, apart: true }))];
}

/** Each column's tickets, oldest arrival first: a Map from column id to tickets, every column present. */
export function ticketsByColumn(board, state) {
  const grouped = new Map(board.columns.map((column) => [column.id, []]));
  for (const ticket of [...state.tickets].sort((a, b) => a.arrival - b.arrival)) grouped.get(ticket.column)?.push(ticket);
  return grouped;
}

/** What a card shows: id, type, title, who has it, and whether it waits for the person (assigned to the human, open). */
export function cardOf(board, ticket) {
  const human = humanOf(board);
  return { id: ticket.id, type: ticket.type, title: ticket.title, who: actorName(board, ticket.assignee), waits: Boolean(human) && ticket.assignee === human.id && !isClosed(ticket) };
}

/** A board's short summary, from `summary` as GET /api/boards gives it: tickets per column, and paused (or not started yet). */
export function boardSummary(board) {
  const summary = board.summary ?? { tickets: 0, columns: {}, paused: false };
  if (summary.error) return summary.error;
  const counts = columnsInOrder(board).filter((column) => summary.columns?.[column.id]).map((column) => `${column.name} ${summary.columns[column.id]}`);
  const tickets = summary.tickets ? `${summary.tickets} ticket${summary.tickets === 1 ? "" : "s"}: ${counts.join(", ")}` : "No tickets";
  return summary.paused ? `${tickets} · ${summary.started === false ? "Not started" : "Paused"}` : tickets;
}

const words = (value) => (typeof value === "string" ? value : (value?.message ?? value?.reason ?? ""));
const runOf = (running) => (typeof running === "string" ? running : (running?.run ?? running?.id ?? null));

const oneLine = (text) => String(text ?? "").replace(/\s+/g, " ").trim();

/** What each item the pump passed over waits for, one line each: the ticket, or an idle call, and why. */
const blockedLines = (pump) => (Array.isArray(pump?.blocked) ? pump.blocked : []).map((entry) => `${entry.ticket ?? "An idle call"} waits: ${oneLine(entry.reason)}`);
const withDetails = (line, details) => (details.length ? { ...line, details } : line);

/**
 * The board's status line: `{ kind, text, run, details? }`, `kind` one of problem, paused, running, waiting, blocked,
 * idle, `run` the run in progress to open, and `details` lines under it, one per ticket: each item the pump passed over
 * and why, and, when nothing runs, what each open ticket that no team can take now waits for (board.js `waitsOf`), so
 * that a board never sits idle with open tickets and says nothing. `pump` is what the tickets route carries when the
 * pump runs (`{ running, waiting, paused, problem, blocked, setup }`): `running` a run id or `{ run, ticket, actor }`,
 * `waiting` a sentence or `{ reason, until }`, `problem` a sentence or `{ message }`, `blocked` `[{ ticket, reason }]`,
 * `setup` `{ ticket, folder }` while a work folder's setup command runs. Without it, the line says only whether the
 * board is paused.
 */
export function statusLine(board, state, pump) {
  const paused = Boolean(state.paused || pump?.paused);
  if (pump?.problem) return { kind: "problem", text: words(pump.problem), run: null };
  const running = pump?.running ?? null;
  const run = running ? runOf(running) : null;
  const what = running && typeof running === "object" ? `${actorName(board, running.actor)}${running.ticket ? ` on ${running.ticket}` : ""}` : "a team";
  if (paused && state.started === false && !running) return { kind: "paused", text: "Not started: no team is called until you start the board.", run: null };
  if (paused) {
    const text = running ? `Paused: the run in progress (${what}) goes on to its end, then no team is called until you resume it.` : "Paused: no team is called until you resume it.";
    return { kind: "paused", text, run };
  }
  const blocked = blockedLines(pump);
  if (running) return withDetails({ kind: "running", text: `Running: ${what}.`, run }, blocked);
  if (pump?.setup) return withDetails({ kind: "running", text: `Setting up the work folder of ${pump.setup.ticket ?? "an idle call"}…`, run: null }, blocked);
  if (pump?.waiting) {
    const line = { kind: "waiting", text: `Waiting: ${words(pump.waiting)}`, run: null };
    return withDetails(pump.waiting.until ? { ...line, until: pump.waiting.until } : line, blocked);
  }
  if (blocked.length) return { kind: "blocked", text: "Nothing can run now: the place of each call could not be made.", run: null, details: blocked };
  if (!pump) return { kind: "idle", text: "Not paused.", run: null };
  const waits = waitsOf(board, state).map((entry) => entry.text);
  return waits.length ? { kind: "idle", text: "Nothing can run now.", run: null, details: waits } : { kind: "idle", text: "Nothing to do now.", run: null };
}

/** The board's button for its pump: Start before it was ever started, then Pause and Resume. */
export const pauseLabel = (state) => (!state.paused ? "Pause" : state.started === false ? "Start" : "Resume");

/** Whether the rules need a note for this entry: refused without one, allowed with one. */
function noteNeeded(board, state, ticket, human, action) {
  return Boolean(decide(board, state, ticket, human, action)) && !decide(board, state, ticket, human, { ...action, note: "note" });
}

/**
 * The entries of a ticket's menu for the person, from the rules: each action `allowedActions` gives, a move per
 * column `decide` lets the card be moved to (in the columns' order), and a return per column of `returnTargets`.
 * Each entry is `{ action, column?, label, note, primary }`: `note` whether the rules ask a note for it, `primary`
 * the person's decision on a ticket in User review, which comes first.
 */
export function ticketActions(board, state, ticket) {
  const human = humanOf(board);
  if (!human || !ticket) return [];
  const entries = [];
  for (const action of allowedActions(board, state, ticket, human)) {
    if (action === "move") {
      for (const column of columnsInOrder(board)) {
        if (decide(board, state, ticket, human, { type: "move", column: column.id })) continue;
        entries.push({ action, column: column.id, label: `Move to ${column.name}`, note: false, primary: false });
      }
    } else if (action === "return") {
      for (const column of returnTargets(board, state, ticket, human)) {
        entries.push({ action, column, label: `Return to ${columnName(board, column)}`, note: noteNeeded(board, state, ticket, human, { type: action, column }), primary: false });
      }
    } else {
      entries.push({ action, label: ACTION_LABELS[action] ?? action, note: noteNeeded(board, state, ticket, human, { type: action }), primary: PRIMARY.includes(action) });
    }
  }
  return [...entries.filter((entry) => entry.primary), ...entries.filter((entry) => !entry.primary)];
}

/** The body of the person's action on a ticket, with the revision it was read at; a note only when given. */
export function actionBody(ticket, entry, note) {
  const body = { action: entry.action, ticket: ticket.id, revision: ticket.revision };
  if (entry.column) body.column = entry.column;
  if (typeof note === "string" && note.trim()) body.note = note.trim();
  return body;
}

/** What a card dropped on a column sends: a move, or nothing when it is dropped where it is. */
export function dropAction(ticket, column) {
  return ticket.column === column ? null : actionBody(ticket, { action: "move", column });
}

/** The person's new ticket: a story in the first column the human creates in (Backlog by default). */
export function newTicketAction(board, { title, description }) {
  return { action: "create", ticketType: "story", column: humanOf(board)?.creates[0] ?? "backlog", title: title.trim(), description: description.trim() };
}

/**
 * The board's teams whose workflow cannot start without a model and keeps none, grouped by workflow: `{ lacking:
 * [{ workflow, teams: [name] }], missing: [name] }`, `missing` the teams whose workflow does not exist. `workflows`
 * are as GET /api/workflows lists them; `needs(workflow)` says whether one lacks its model (workflow-model.js).
 */
export function teamsLackingModel(board, workflows, needs) {
  const byId = new Map(workflows.map((workflow) => [workflow.id, workflow]));
  const lacking = new Map();
  const missing = [];
  for (const actor of board.actors) {
    if (actor.kind !== "team") continue;
    const workflow = byId.get(actor.workflowId);
    if (!workflow) missing.push(actor.name);
    else if (needs(workflow)) {
      if (!lacking.has(workflow.id)) lacking.set(workflow.id, { workflow, teams: [] });
      lacking.get(workflow.id).teams.push(actor.name);
    }
  }
  return { lacking: [...lacking.values()], missing };
}

/**
 * What the model step does with a new answer: "board" when no workflow lacks a model any more, "trim" when the
 * workflows lacking one are among those already shown (`shown`, their ids, or null before the step is drawn), so the
 * fields of the others go, and "draw" when one is not shown yet, so the step is drawn again.
 */
export function gateChange(shown, lacking) {
  if (!lacking.length) return "board";
  if (!shown) return "draw";
  return lacking.every((item) => shown.includes(item.workflow.id)) ? "trim" : "draw";
}

const andList = (items) => (items.length < 3 ? items.join(" and ") : `${items.slice(0, -1).join(", ")}, and ${items.at(-1)}`);

/**
 * The model step's fields, from `teamsLackingModel`'s `lacking`: `every`, when more than one workflow lacks a model,
 * the one field put first, "Model for every team", which keeps the model chosen for every listed workflow at once
 * (`workflows`, their ids); and `each`, a field per workflow, below it, for whoever wants them different.
 */
export function modelGate(lacking) {
  if (lacking.length < 2) return { every: null, each: lacking };
  const teams = lacking.flatMap((item) => item.teams);
  return {
    every: { label: "Model for every team", note: `Kept for every workflow listed below, at once: ${andList(teams)}. Choose a model under a workflow to give it another.`, workflows: lacking.map((item) => item.workflow.id) },
    each: lacking,
  };
}

/**
 * The workflows the field for every team keeps its model for, read when the person chooses it: those that lack a
 * model at that moment, so that a model already chosen for a workflow below is never overwritten.
 */
export function everyTeamModel(board, workflows, needs) {
  return teamsLackingModel(board, workflows, needs).lacking.map((item) => item.workflow.id);
}

/** A ticket's links, as ticket ids: its parent, its children, what it depends on, and what depends on it. */
export function ticketLinks(state, ticket) {
  return {
    parent: ticket.parent ?? null,
    children: state.tickets.filter((item) => item.parent === ticket.id).map((item) => item.id),
    dependsOn: [...ticket.dependsOn],
    dependents: state.tickets.filter((item) => item.dependsOn.includes(ticket.id)).map((item) => item.id),
  };
}

/** A note as the ticket's window shows it: who, when, its kind's name, and whether it stands out (a drift, a question). */
export function noteView(board, note) {
  return { who: actorName(board, note.actor), at: note.at, kind: NOTE_KINDS[note.kind] ?? note.kind, standsOut: STANDS_OUT.includes(note.kind), text: note.text };
}

const number = (n) => Number(n ?? 0).toLocaleString("en-US");

/** A call as the ticket's window shows it: its team, how it started, its tokens, its cost, and its run. */
export function callView(board, call) {
  const cost = Number.isFinite(call.cost) ? `$${Number(call.cost.toPrecision(3))}` : "";
  return { team: actorName(board, call.actor), start: call.start === "resumed" ? "Resumed" : "Fresh", tokens: `${number(call.tokens?.input)} in · ${number(call.tokens?.output)} out`, cost, run: call.run, at: call.at };
}

/** A new board: the default columns, types, actors, and settings of board.js, with no id. */
export function newBoard() {
  return defaultBoard();
}

const limit = (value) => (String(value ?? "").trim() === "" ? null : Number.isFinite(Number(value)) ? Number(value) : value);
const settingsOf = (values) => ({ humanInTheLoop: Boolean(values.humanInTheLoop), reviewLimit: limit(values.reviewLimit) ?? values.reviewLimit, retryLimit: limit(values.retryLimit) });

/**
 * A user's board's definition from its settings window: its name, its columns' names (the roles stay; an emptied
 * name is the role's), each team's workflow, the settings, and the folder. The rules check it (normalizeBoard).
 */
export function boardFromSettings(board, values) {
  const { builtin, folder, summary, ...definition } = structuredClone(board);
  const names = values.columnNames ?? {};
  return {
    ...definition,
    name: String(values.name ?? board.name).trim(),
    columns: board.columns.map((column) => ({ ...column, name: (names[column.id] ?? column.name).trim() || COLUMN_NAMES[column.role] || column.id })),
    actors: board.actors.map((actor) => (actor.kind === "team" && values.workflows?.[actor.id] !== undefined ? { ...actor, workflowId: values.workflows[actor.id] || null } : { ...actor })),
    settings: { ...board.settings, ...settingsOf(values) },
    source: sourceOf(board, values),
  };
}

/** The board's source as the settings window gives it: the directory and the setup command, trimmed; left out, the board's own. */
const sourceOf = (board, values) => ({
  ...board.source,
  folder: String(values.folder ?? board.source.folder).trim(),
  setup: String(values.setup ?? board.source.setup ?? "").trim(),
});

/**
 * What a predefined board's settings window sends (PUT /api/boards/<id>/settings): settings, source, and the workflow
 * of each team whose select names one (an empty select sends nothing, so the team keeps the workflow it has).
 */
export function settingsFrom(board, values) {
  const workflows = Object.fromEntries(Object.entries(values.workflows ?? {}).filter(([, workflowId]) => workflowId));
  return { settings: settingsOf(values), source: sourceOf(board, values), workflows };
}
