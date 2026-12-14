// What the Kanban views show, as plain functions the Web tests can check without a DOM: the columns in order, a
// card, a board's summary and status line, the entries of a card's menu, the body each action sends, the teams that
// lack a model, a ticket's links, notes, calls, and four parts, the question before a folder is made a repository,
// and the definition and settings the settings window sends. It
// decides nothing: what the person may do comes from board.js (`allowedActions`, `returnTargets`, `decide`), and the
// server refuses anything else with the rules' sentence. The views (boards.js, board-view.js, ticket-view.js,
// board-settings.js) draw what these functions answer.
import { CLOSED, COLUMN_NAMES, DEFAULT_SETTINGS, allowedActions, apply, decide, defaultBoard, returnTargets, roleOf, waitsOf } from "./board.js";

/** The roles of the columns that stand apart from the main line: drawn last. */
export const APART = ["feedback", "cancelled"];

/**
 * What a menu or a button says for each action of the person, where the ticket stands does not change it. An action
 * that sends a ticket to someone says to whom (`actionLabel`): `ask` and `user-reject` "Send back to <creator>", and
 * `reopen` from Feedback "Answer" when the team that asked gets it back (`sentTo`).
 */
export const ACTION_LABELS = {
  advance: "Advance",
  ask: "Send back",
  approve: "Approve",
  reopen: "Reopen",
  cancel: "Cancel",
  note: "Add a note",
  "user-approve": "Approve",
  "user-reject": "Send back",
};

/** The actions that come first, as buttons that stand out: the person's decision on a ticket that waits for it. */
const PRIMARY = ["user-approve", "user-reject"];

const NOTE_KINDS = { note: "Note", approval: "Approval", drift: "Drift", question: "Questions", answer: "Answer", reopen: "Reopened", return: "Returned", system: "Board" };
const STANDS_OUT = ["drift", "question"];

const andList = (items) => (items.length < 3 ? items.join(" and ") : `${items.slice(0, -1).join(", ")}, and ${items.at(-1)}`);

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
const list = (items) => (Array.isArray(items) ? items : []);

const oneLine = (text) => String(text ?? "").replace(/\s+/g, " ").trim();

/** What each item the pump passed over waits for, one line each: the ticket, or an idle call, and why. */
const blockedLines = (pump) => list(pump?.blocked).map((entry) => `${entry.ticket ?? "An idle call"} waits: ${oneLine(entry.reason)}`);
const withDetails = (line, details) => (details.length ? { ...line, details } : line);

/**
 * The board's status line: `{ kind, text, runs, details?, until?, ask?, folder? }`, `kind` one of problem, paused,
 * running, waiting, blocked, idle, `runs` the runs in progress, each `{ run, label }` with its button's label, and
 * `details` lines under it, one per ticket: each item the pump passed over and why, and, while a slot is free (fewer
 * calls than the board's `concurrency`), what each open ticket that no team can take now waits for (board.js
 * `waitsOf`), so that a board never sits idle with open tickets and says nothing. `pump` is what the tickets route
 * carries when the pump runs (`{ running, waiting, paused, problem, blocked, setup }`): `running` the calls in
 * progress, `[{ run, ticket, actor }]`, `waiting` a sentence or `{ reason, until }`, `problem` a sentence or
 * `{ message, ask?, folder? }` (`ask: "make"` when the board's folder holds files and may be made a repository, which
 * the line passes on), `blocked` `[{ ticket, reason }]`, `setup` `[{ ticket, folder }]`, the work folders whose setup
 * command runs now. Without it, the line says only whether the board is paused.
 */
export function statusLine(board, state, pump) {
  const paused = Boolean(state.paused || pump?.paused);
  if (pump?.problem) {
    const { ask, folder } = typeof pump.problem === "object" ? pump.problem : {};
    return { kind: "problem", text: words(pump.problem), runs: [], ...(ask ? { ask, folder: folder ?? board.source?.folder ?? "" } : {}) };
  }
  const running = list(pump?.running);
  const setup = list(pump?.setup);
  const runs = running.map((entry) => ({ run: entry.run, label: `Open ${actorName(board, entry.actor)}'s run` }));
  const what = andList(running.map((entry) => `${actorName(board, entry.actor)}${entry.ticket ? ` on ${entry.ticket}` : ""}`));
  if (paused && state.started === false && !running.length) return { kind: "paused", text: "Not started: no team is called until you start the board.", runs };
  if (paused) {
    const text = !running.length ? "Paused: no team is called until you resume it." : running.length === 1 ? `Paused: the run in progress (${what}) goes on to its end, then no team is called until you resume it.` : `Paused: the runs in progress (${what}) go on to their end, then no team is called until you resume it.`;
    return { kind: "paused", text, runs };
  }
  const blocked = blockedLines(pump);
  // A slot is free while fewer calls run, or set up, than the board has teams at work at once.
  const free = running.length + setup.length < (board.settings?.concurrency ?? DEFAULT_SETTINGS.concurrency);
  const waits = () => (pump && free ? waitsOf(board, state).map((entry) => entry.text) : []);
  if (running.length || setup.length) {
    const text = [running.length ? `Running: ${what}.` : "", setup.length ? `Setting up the work folder of ${andList(setup.map((entry) => entry.ticket ?? "an idle call"))}…` : ""].filter(Boolean).join(" ");
    return withDetails({ kind: "running", text, runs }, [...blocked, ...waits()]);
  }
  if (pump?.waiting) {
    const line = { kind: "waiting", text: `Waiting: ${words(pump.waiting)}`, runs };
    return withDetails(pump.waiting.until ? { ...line, until: pump.waiting.until } : line, blocked);
  }
  if (blocked.length) return { kind: "blocked", text: "Nothing can run now: the place of each call could not be made.", runs, details: blocked };
  if (!pump) return { kind: "idle", text: "Not paused.", runs };
  const open = waits();
  return open.length ? { kind: "idle", text: "Nothing can run now.", runs, details: open } : { kind: "idle", text: "Nothing to do now.", runs };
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
 * the person's decision on a ticket in User review, which comes first. `notes`, the ticket's notes when they are
 * known, say who asked about a ticket in Feedback.
 */
export function ticketActions(board, state, ticket, notes = []) {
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
      const entry = { action, label: ACTION_LABELS[action], note: noteNeeded(board, state, ticket, human, { type: action }), primary: PRIMARY.includes(action) };
      entries.push({ ...entry, ...sentTo(board, state, ticket, human, action, notes) });
    }
  }
  return [...entries.filter((entry) => entry.primary), ...entries.filter((entry) => !entry.primary)];
}

/** An actor as the person reads it after "to": "you" for the person, else its name. */
const toWhom = (board, id) => (board.actors.find((actor) => actor.id === id)?.kind === "human" ? "you" : actorName(board, id));

/**
 * What the entry of an action that sends a ticket to someone says: its label, which names where the ticket goes, and
 * `dialog`, the words of the note it asks for (`{ title, text, field }`). An ask and the person's send-back go to the
 * ticket's creator. A reopen from Feedback is the answer to the questions of the team that asked last (the author of
 * the last `question` note) when that team takes the ticket where the rules send it back; else, the asker being the
 * person or not known, a reopen that says to which column. Nothing for any other action.
 */
function sentTo(board, state, ticket, human, action, notes) {
  if (action === "ask" || action === "user-reject") {
    const mine = ticket.creator === human.id;
    const then = mine ? "It waits for you in Feedback, where you answer each point and reopen it, or cancel it." : `${actorName(board, ticket.creator)} answers each point and sends it to you again, or cancels it.`;
    return { label: `Send back to ${toWhom(board, ticket.creator)}`, dialog: { title: `Send back: ${ticket.id}`, text: `Write your questions and your opinion. ${then}`, field: "Questions and opinion" } };
  }
  if (action === "reopen" && roleOf(ticket.column) === "feedback") {
    const reopened = apply(board, state, { type: "reopen", ticket: ticket.id, actor: human.id, note: "answer" });
    const column = reopened.state?.tickets.find((item) => item.id === ticket.id)?.column;
    const asker = (notes ?? []).findLast((note) => note.kind === "question")?.actor;
    const team = board.actors.find((actor) => actor.id === asker && actor.kind === "team" && actor.takes.some((take) => take.column === column && take.type === ticket.type));
    if (!team) return { dialog: { title: `Reopen: ${ticket.id}`, text: `Your answer sends it back to ${columnName(board, column)}.`, field: "Answer" } };
    return { label: "Answer", dialog: { title: `Answer: ${ticket.id}`, text: `Your answer goes back to ${team.name}, which is called on the context it asked from.`, field: "Answer" } };
  }
  return {};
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

/**
 * A ticket's four parts, the user story a ticket is written as, then what was seen that shows why: each `[field,
 * label]`, the label the line of the description starts with. The board's tools write a team's ticket so, and the new
 * ticket form the person's.
 */
export const STORY_PARTS = [["story", "Story"], ["builds", "Builds"], ["untouched", "Not touched"], ["accepted", "Accepted when"], ["evidence", "Evidence"]];

/** A ticket's description from its parts, one `<label>: <text>` each, in order; a part left empty is left out. */
export function storyDescription(parts) {
  return STORY_PARTS.flatMap(([field, label]) => {
    const value = String(parts[field] ?? "").trim();
    return value ? [`${label}: ${value}`] : [];
  }).join("\n");
}

const PART_LINE = new RegExp(`^(${STORY_PARTS.map(([, label]) => label).join("|")}):[ \t]*(.*)$`);

/**
 * A description read as its parts: `{ before, parts: [{ label, text }] }`, `before` what comes before the first part,
 * and each part a line that starts with its label, with the lines after it up to the next part. A description with
 * no part is all `before`.
 */
export function storyParts(description) {
  const before = [];
  const parts = [];
  for (const line of String(description ?? "").split("\n")) {
    const found = PART_LINE.exec(line);
    if (found) parts.push({ label: found[1], lines: [found[2]] });
    else (parts.at(-1)?.lines ?? before).push(line);
  }
  return { before: before.join("\n").trim(), parts: parts.map((part) => ({ label: part.label, text: part.lines.join("\n").trim() })) };
}

/** The person's new ticket: a story in the first column the human creates in (Backlog by default), in its four parts. */
export function newTicketAction(board, { title, ...parts }) {
  return { action: "create", ticketType: "story", column: humanOf(board)?.creates[0] ?? "backlog", title: title.trim(), description: storyDescription(parts) };
}

/** What the folder field says when the person would not have the board make a folder a repository. */
export const NOT_MADE = "Not a repository: choose another folder, or make it one.";

/**
 * The question before the board makes a folder with files a git repository, for `confirmDialog`: what will happen,
 * and the folder's first names as the workspaces' `inspect` found them (`{ kind: "files", count, more?, entries }`).
 */
export function makeQuestion(folder, inspected) {
  const count = Number(inspected.count ?? 0);
  const files = `${inspected.more ? "more than " : ""}${count.toLocaleString("en-US")} file${count === 1 && !inspected.more ? "" : "s"}`;
  return {
    title: `Make ${folder} a git repository?`,
    text: `It holds ${files} and is not a git repository. The board makes it one, with a first commit of the files that are there, on the branch main, and adds the working rules files it lacks. Everything a .gitignore does not leave out is committed. Nothing is pushed anywhere.`,
    items: list(inspected.entries).map((name) => ({ label: name, detail: "" })),
    confirm: "Make it a repository",
    cancel: "Leave it as it is",
  };
}

/**
 * Ask the person whether the board may make a folder a git repository: `{ answer }`, `"make"` (yes), `"no"`, or
 * `"none"` (the folder needs no question: empty, missing, or a repository already), or `{ error }`, the sentence that
 * stops the folder from being given (git missing, or the folder could not be looked at). `inspect(folder)` is
 * board-client.js's `inspectFolder`, `confirm(question)` dialog.js's `confirmDialog`.
 */
export async function askToMake(folder, { inspect, confirm }) {
  const found = await inspect(folder);
  if (found.error) return { error: found.error };
  if (found.kind === "no-git") return { error: found.message };
  if (found.kind !== "files") return { answer: "none" };
  return { answer: (await confirm(makeQuestion(folder, found))) ? "make" : "no" };
}

/**
 * Save a board's settings with its folder, the settings window's Create or Save: a folder given is asked about
 * (`askToMake`) at every save, so one a failed make left as it was is asked about again; git missing or a no saves
 * nothing (`{ stop }`, the sentence). Else `save()` (the request's answer, `{ ok, body }`), and on yes, once saved,
 * `make(id)` with the board's id or, for a new board, the id its creation answered: `{ saved, failure }`, `failure`
 * the make's sentence or null.
 */
export async function saveWithFolder({ folder, id, inspect, confirm, save, make }) {
  const given = String(folder ?? "").trim();
  const asked = given ? await askToMake(given, { inspect, confirm }) : { answer: "none" };
  if (asked.error) return { stop: asked.error };
  if (asked.answer === "no") return { stop: NOT_MADE };
  const saved = await save();
  if (!saved.ok) return { saved, failure: null };
  return { saved, failure: asked.answer === "make" ? await make(id ?? saved.body.id) : null };
}

/**
 * The status line's question, for a board the pump paused because its folder holds files and is not a repository:
 * the sentence to show, empty once made. A folder that needs no question by now is made all the same, which adds the
 * rules files it lacks and lets the paused board go on.
 */
export async function answerMakeQuestion(folder, id, { inspect, confirm, make }) {
  const asked = await askToMake(folder, { inspect, confirm });
  if (asked.error) return asked.error;
  if (asked.answer === "no") return NOT_MADE;
  return (await make(id)) ?? "";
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

/** Whether two kept models are the same model: the same model of the same provider, whatever its effort. */
const sameModel = (a, b) => Boolean(a && b) && a.providerId === b.providerId && a.modelId === b.modelId;

/**
 * What the models form shows for a board: `{ top, items: [{ workflow, teams, override, model }] }`, one item per
 * workflow, labelled with the names of the teams that run it, since a model belongs to the workflow. `model` is the
 * workflow's kept model, or null. In the gate (`all` false) the items are the workflows that lack a model
 * (`needs`, workflow-model.js), none overridden, and `top` is null. With `all`, for a board's settings, `board`'s teams
 * as the form chose them: every team workflow whose agents include one without a model, `top` the model most of them
 * keep, and an item overridden when it keeps another. `workflows` are as GET /api/workflows lists them.
 */
export function modelChoices(board, workflows, needs, { all = false } = {}) {
  if (!all) return { top: null, items: teamsLackingModel(board, workflows, needs).lacking.map(({ workflow, teams }) => ({ workflow, teams, override: false, model: null })) };
  const byId = new Map(workflows.map((workflow) => [workflow.id, workflow]));
  const grouped = new Map();
  for (const actor of board.actors) {
    const workflow = actor.kind === "team" ? byId.get(actor.workflowId) : null;
    if (!workflow?.agentsWithoutModel?.length) continue;
    if (!grouped.has(workflow.id)) grouped.set(workflow.id, { workflow, teams: [] });
    grouped.get(workflow.id).teams.push(actor.name);
  }
  // The most shared model: the one most workflows keep, the first of them on a tie.
  const counts = [];
  for (const { workflow } of grouped.values()) {
    const kept = workflow.options?.model;
    if (!kept) continue;
    const seen = counts.find((entry) => sameModel(entry.model, kept));
    if (seen) seen.count += 1;
    else counts.push({ model: kept, count: 1 });
  }
  const top = counts.reduce((best, entry) => (entry.count > (best?.count ?? 0) ? entry : best), null)?.model ?? null;
  const items = [...grouped.values()].map(({ workflow, teams }) => {
    const model = workflow.options?.model ?? null;
    return { workflow, teams, override: Boolean(model) && !sameModel(model, top), model };
  });
  return { top, items };
}

/**
 * What pressing the models form's button keeps: `{ keep: [{ workflowId, model }], problems }`. Each item not
 * overridden gets `top`, each overridden one (`own`, by workflow id, its model or null) its own model; a workflow that
 * keeps that model already is left as it is, its effort with it. An item left with no model while its workflow cannot
 * start without one is a problem, and then nothing is kept.
 */
export function modelsToKeep(choices, { top, own }) {
  const keep = [];
  const problems = [];
  let lacksTop = false;
  for (const item of choices.items) {
    const overridden = Object.hasOwn(own, item.workflow.id);
    const model = overridden ? own[item.workflow.id] : top;
    if (!model) {
      if (item.model || !item.workflow.needsModel) continue;
      if (overridden) problems.push(`Choose a model for ${andList(item.teams)}, or untick Override the model.`);
      else lacksTop = true;
      continue;
    }
    if (!sameModel(model, item.model)) keep.push({ workflowId: item.workflow.id, model });
  }
  if (lacksTop) problems.unshift("Choose the model for every team.");
  return problems.length ? { keep: [], problems } : { keep, problems };
}

/** Whether two choices of a model field say the same: both empty, or the same model. */
const sameChoice = (a, b) => (!a && !b) || sameModel(a, b);

/** Whether a workflow's entry in the form, `{ override, model }`, says the same as `item`, its kept state. */
const sameEntry = (entry, item) => entry.override === item.override && (!entry.override || sameChoice(entry.model, item.model));

/**
 * What the models form shows on `choices` (`modelChoices`): `{ top, own }`, `own` by workflow id `{ override, model }`,
 * the workflow's box and the model of its own field. Drawn the first time, it is what is kept. Drawn again on new
 * `choices` (a team given another workflow, or a model kept elsewhere) after `before` showed `draft`, a choice the
 * person made and has not kept stays; the rest, and a workflow listed now and not before, are as `choices` keep them.
 */
export function modelsDraft(choices, before = null, draft = null) {
  const earlier = new Map((before?.items ?? []).map((item) => [item.workflow.id, item]));
  const changedTop = Boolean(before && draft) && !sameChoice(draft.top, before.top);
  const own = {};
  for (const item of choices.items) {
    const id = item.workflow.id;
    const entry = draft?.own?.[id];
    own[id] = entry && earlier.has(id) && !sameEntry(entry, earlier.get(id)) ? entry : { override: item.override, model: item.model };
  }
  return { top: changedTop ? draft.top : choices.top, own };
}

/** Whether the models form, showing `draft` on `choices`, holds a choice that is not kept. */
export function modelsChanged(choices, draft) {
  if (!sameChoice(draft.top, choices.top)) return true;
  return choices.items.some((item) => {
    const entry = draft.own[item.workflow.id];
    return Boolean(entry) && !sameEntry(entry, item);
  });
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

/** The id of the predefined board a new board starts from: Software development. */
export const NEW_BOARD_FROM = "1e0a0240-0000-4000-8000-000000000001";

/**
 * A new board, with no id: the predefined board it starts from (`NEW_BOARD_FROM`, as GET /api/boards gives it) with
 * its columns, types, teams and their workflows, and settings, and no directory or setup command of its own; without
 * it, the rules' default definition.
 */
export function newBoard(from) {
  if (!from) return defaultBoard();
  const { builtin, folder, summary, ...definition } = structuredClone(from);
  return { ...definition, id: null, source: { folder: "", setup: "" } };
}

const limit = (value) => (String(value ?? "").trim() === "" ? null : Number.isFinite(Number(value)) ? Number(value) : value);
const settingsOf = (values) => ({
  humanInTheLoop: Boolean(values.humanInTheLoop),
  reviewLimit: limit(values.reviewLimit) ?? values.reviewLimit,
  retryLimit: limit(values.retryLimit),
  // Left out, the board keeps its own; emptied, the rules' default.
  ...(values.concurrency === undefined ? {} : { concurrency: limit(values.concurrency) ?? DEFAULT_SETTINGS.concurrency }),
});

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
