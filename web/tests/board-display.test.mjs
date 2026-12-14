// What the Kanban views show, worked out without a DOM: the columns in order, a card, a board's summary, its status
// line, the moves a card's menu offers, the action a drop or a menu entry sends, the teams that lack a model, a
// ticket's links, notes, and calls, and a board's definition and settings from its settings window.
import assert from "node:assert/strict";
import { test } from "node:test";
import { allowedActions, apply, defaultBoard, emptyState, normalizeBoard } from "../public/board.js";
import {
  actionBody, boardFromSettings, boardSummary, callView, cardOf, columnsInOrder, dropAction, gateChange, newBoard, newTicketAction,
  everyTeamModel, modelGate, noteView, pauseLabel, settingsFrom, statusLine, teamsLackingModel, ticketActions, ticketLinks, ticketsByColumn,
} from "../public/board-display.js";

const AT = "2026-12-13T10:00:00.000Z";

function board(settings = {}) {
  const value = defaultBoard();
  value.id = "b1";
  value.name = "Dev";
  value.actors = value.actors.filter((actor) => actor.id !== "pm").map((actor) => (actor.kind === "team" ? { ...actor, workflowId: `wf-${actor.id}` } : actor));
  value.settings = { ...value.settings, ...settings };
  return normalizeBoard(value).board;
}

/** Apply actions one after another; each must be accepted. */
function play(b, state, ...actions) {
  for (const action of actions) {
    const result = apply(b, state, { at: AT, ...action });
    assert.equal(result.refusal, undefined, result.refusal);
    state = result.state;
  }
  return state;
}

const story = (title = "Search") => ({ type: "create", actor: "human", ticketType: "story", column: "backlog", title });

test("the columns keep the board's order, with Feedback and Cancelled last, apart", () => {
  const b = board();
  b.columns = [b.columns[8], ...b.columns.slice(0, 8), b.columns[9]];
  const columns = columnsInOrder(b);
  assert.deepEqual(columns.map((column) => column.id), ["backlog", "refinement", "todo", "in-progress", "resolved", "user-review", "done", "merged", "feedback", "cancelled"]);
  assert.deepEqual(columns.filter((column) => column.apart).map((column) => column.id), ["feedback", "cancelled"]);
  assert.equal(columns[2].name, "To do");
});

test("a card shows the id, type, title, who has it, and whether it waits for the person", () => {
  const b = board();
  let state = play(b, emptyState(), story());
  assert.deepEqual(cardOf(b, state.tickets[0]), { id: "T-1", type: "story", title: "Search", who: "Nobody", waits: false });
  state = play(b, state, { type: "take", actor: "viability", ticket: "T-1" });
  assert.equal(cardOf(b, state.tickets[0]).who, "Viability");
  state = play(b, state, { type: "move", actor: "human", ticket: "T-1", column: "user-review" });
  assert.deepEqual(cardOf(b, state.tickets[0]), { id: "T-1", type: "story", title: "Search", who: "You", waits: true });
  state = play(b, state, { type: "user-approve", actor: "human", ticket: "T-1" });
  assert.equal(cardOf(b, state.tickets[0]).waits, false, "a closed ticket waits for nobody");
});

test("tickets are grouped by column, oldest arrival first", () => {
  const b = board();
  const state = play(b, emptyState(), story("A"), story("B"), { type: "move", actor: "human", ticket: "T-1", column: "todo" });
  const grouped = ticketsByColumn(b, state);
  assert.deepEqual(grouped.get("backlog").map((ticket) => ticket.id), ["T-2"]);
  assert.deepEqual(grouped.get("todo").map((ticket) => ticket.id), ["T-1"]);
  assert.deepEqual(grouped.get("done"), []);
});

test("a board's summary counts its tickets per column in the board's order, and says when it is paused", () => {
  const b = board();
  assert.equal(boardSummary({ ...b, summary: { tickets: 0, columns: {}, paused: false } }), "No tickets");
  assert.equal(boardSummary({ ...b, summary: { tickets: 3, columns: { todo: 1, backlog: 2 }, paused: true } }), "3 tickets: Backlog 2, To do 1 · Paused");
  assert.equal(boardSummary({ ...b, summary: { tickets: 0, columns: {}, paused: true, started: false } }), "No tickets · Not started");
  assert.equal(boardSummary({ ...b, summary: { tickets: 1, columns: { backlog: 1 }, paused: false } }), "1 ticket: Backlog 1");
  assert.equal(boardSummary({ ...b, summary: { tickets: 0, columns: {}, paused: false, error: "state.json does not read." } }), "state.json does not read.");
});

test("the status line says what runs, what it waits for, that it is paused, or its problem", () => {
  const b = board();
  const state = emptyState();
  assert.deepEqual(statusLine(b, { ...state, paused: false }), { kind: "idle", text: "Not paused.", run: null });
  assert.deepEqual(statusLine(b, { ...state, paused: true }), { kind: "paused", text: "Paused: no team is called until you resume it.", run: null });
  assert.deepEqual(statusLine(b, { ...state, paused: true, started: false }), { kind: "paused", text: "Not started: no team is called until you start the board.", run: null });
  assert.deepEqual([pauseLabel({ paused: true, started: false }), pauseLabel({ paused: false, started: true }), pauseLabel({ paused: true, started: true }), pauseLabel({ paused: true })], ["Start", "Pause", "Resume", "Resume"]);
  const running = { running: { run: "r1", ticket: "T-4", actor: "developer" }, waiting: null, paused: false, problem: null };
  assert.deepEqual(statusLine(b, state, running), { kind: "running", text: "Running: Developer on T-4.", run: "r1" });
  assert.deepEqual(statusLine(b, state, { running: { run: "r2", ticket: null, actor: "viability" } }), { kind: "running", text: "Running: Viability.", run: "r2" });
  assert.deepEqual(statusLine(b, { ...state, paused: true }, running), { kind: "paused", text: "Paused: the run in progress (Developer on T-4) goes on to its end, then no team is called until you resume it.", run: "r1" });
  assert.deepEqual(statusLine(b, state, { waiting: { reason: "The provider is down.", until: "2026-12-13T10:05:00.000Z" } }), { kind: "waiting", text: "Waiting: The provider is down.", run: null, until: "2026-12-13T10:05:00.000Z" });
  assert.deepEqual(statusLine(b, state, { waiting: "The credit ran out." }), { kind: "waiting", text: "Waiting: The credit ran out.", run: null });
  assert.deepEqual(statusLine(b, state, { problem: "The folder is not a repository.", running }), { kind: "problem", text: "The folder is not a repository.", run: null });
  assert.deepEqual(statusLine(b, state, { problem: { message: "No workflow." } }), { kind: "problem", text: "No workflow.", run: null });
  assert.deepEqual(statusLine(b, state, { running: null, waiting: null, paused: false, problem: null }), { kind: "idle", text: "Nothing to do now.", run: null });
});

test("a card's menu offers exactly the person's allowed actions, a move per allowed column, and a return per target", () => {
  const b = board();
  const state = play(b, emptyState(), story());
  const ticket = state.tickets[0];
  const entries = ticketActions(b, state, ticket);
  const types = [...new Set(entries.map((entry) => entry.action))];
  assert.deepEqual(types.toSorted(), allowedActions(b, state, ticket, "human").toSorted());
  const moves = entries.filter((entry) => entry.action === "move").map((entry) => entry.column);
  assert.ok(!moves.includes("backlog"), "not where it is");
  assert.ok(!moves.includes("in-progress"), "the rules refuse a hand move to In progress");
  assert.ok(moves.includes("feedback") && moves.includes("todo"));
  assert.equal(entries.find((entry) => entry.action === "move" && entry.column === "todo").label, "Move to To do");
  const cancel = entries.find((entry) => entry.action === "cancel");
  assert.equal(cancel.note, false);
  assert.equal(entries.find((entry) => entry.action === "note").note, true);
  // Every action the rules give has a label, the ask the rules put in place of reject included.
  assert.deepEqual(entries.filter((entry) => entry.label === entry.action).map((entry) => entry.action), []);
  assert.equal(entries.find((entry) => entry.action === "ask").label, "Send to Feedback");
});

test("in User review, Approve and Reject come first, and Reject asks for a note", () => {
  const b = board();
  const state = play(b, emptyState(), story(), { type: "move", actor: "human", ticket: "T-1", column: "user-review" });
  const entries = ticketActions(b, state, state.tickets[0]);
  assert.deepEqual(entries.slice(0, 2).map((entry) => [entry.action, entry.label, entry.note]), [["user-approve", "Approve", false], ["user-reject", "Reject", true]]);
  assert.ok(entries.slice(0, 2).every((entry) => entry.primary));
  assert.ok(entries.slice(2).every((entry) => !entry.primary));
});

test("a closed ticket offers what the rules leave: a note, and moves by hand", () => {
  const b = board();
  const state = play(b, emptyState(), story(), { type: "move", actor: "human", ticket: "T-1", column: "cancelled" });
  const types = new Set(ticketActions(b, state, state.tickets[0]).map((entry) => entry.action));
  assert.deepEqual([...types].toSorted(), allowedActions(b, state, state.tickets[0], "human").toSorted());
});

test("a drop and a menu entry send the action with the ticket's revision", () => {
  const b = board();
  const state = play(b, emptyState(), story(), { type: "move", actor: "human", ticket: "T-1", column: "todo" });
  const ticket = state.tickets[0];
  assert.ok(ticket.revision > 0);
  assert.deepEqual(dropAction(ticket, "refinement"), { action: "move", ticket: "T-1", revision: ticket.revision, column: "refinement" });
  assert.equal(dropAction(ticket, "todo"), null, "a drop where it is sends nothing");
  assert.deepEqual(actionBody(ticket, { action: "note" }, " Looks good "), { action: "note", ticket: "T-1", revision: ticket.revision, note: "Looks good" });
  assert.deepEqual(actionBody(ticket, { action: "return", column: "backlog" }), { action: "return", ticket: "T-1", revision: ticket.revision, column: "backlog" });
});

test("a new ticket is the person's default: a story in the human's first column", () => {
  const b = board();
  assert.deepEqual(newTicketAction(b, { title: " Search ", description: "Find things." }), { action: "create", ticketType: "story", column: "backlog", title: "Search", description: "Find things." });
  assert.equal(apply(b, emptyState(), { at: AT, actor: "human", type: "create", ...newTicketAction(b, { title: "x", description: "" }), action: undefined }).refusal, undefined);
});

test("the teams whose workflow needs a model are grouped by workflow; a missing workflow is named", () => {
  const b = board();
  b.actors.find((actor) => actor.id === "qa").workflowId = "wf-developer";
  const workflows = [
    { id: "wf-developer", name: "Coder", needsModel: true, options: { model: null } },
    { id: "wf-viability", name: "Viability", needsModel: true, options: { model: { modelId: "m" } } },
    { id: "wf-architect", name: "Architect", needsModel: false, options: { model: null } },
  ];
  const needs = (workflow) => Boolean(workflow.needsModel) && !workflow.options?.model;
  const { lacking, missing } = teamsLackingModel(b, workflows, needs);
  assert.deepEqual(lacking.map((item) => [item.workflow.id, item.teams]), [["wf-developer", ["Developer", "QA"]]]);
  assert.deepEqual(missing, ["Peer reviewer", "Designer", "Security", "Technical writer", "Merger"]);
});

test("a ticket's links: its parent, its children, what it depends on, and what depends on it", () => {
  const b = board();
  const state = play(b, emptyState(), story(),
    { type: "create", actor: "human", ticketType: "development", column: "todo", title: "Code", parent: "T-1" },
    { type: "create", actor: "human", ticketType: "qa", column: "todo", title: "Test", parent: "T-1", dependsOn: ["T-2"] });
  const byId = (id) => state.tickets.find((ticket) => ticket.id === id);
  assert.deepEqual(ticketLinks(state, byId("T-1")), { parent: null, children: ["T-2", "T-3"], dependsOn: [], dependents: [] });
  assert.deepEqual(ticketLinks(state, byId("T-2")), { parent: "T-1", children: [], dependsOn: [], dependents: ["T-3"] });
  assert.deepEqual(ticketLinks(state, byId("T-3")), { parent: "T-1", children: [], dependsOn: ["T-2"], dependents: [] });
});

test("a note says who and its kind, and a drift and a question stand out; a call says its team, start, tokens, and cost", () => {
  const b = board();
  assert.deepEqual(noteView(b, { at: AT, actor: "developer", kind: "drift", text: "Bigger." }), { who: "Developer", at: AT, kind: "Drift", standsOut: true, text: "Bigger." });
  assert.deepEqual(noteView(b, { at: AT, actor: "human", kind: "question", text: "Why?" }).standsOut, true);
  assert.deepEqual(noteView(b, { at: AT, actor: "system", kind: "system", text: "Tried." }), { who: "The board", at: AT, kind: "Board", standsOut: false, text: "Tried." });
  assert.deepEqual(callView(b, { run: "r1", actor: "qa", start: "resumed", tokens: { input: 12000, output: 345 }, cost: 0.0123, at: AT }),
    { team: "QA", start: "Resumed", tokens: "12,000 in · 345 out", cost: "$0.0123", run: "r1", at: AT });
  assert.equal(callView(b, { run: "r2", actor: "gone", start: "fresh", tokens: { input: 0, output: 0 }, cost: null, at: AT }).cost, "");
  assert.equal(callView(b, { run: "r2", actor: "gone", start: "fresh", tokens: { input: 0, output: 0 }, cost: null, at: AT }).team, "gone");
});

test("a new board starts from the default columns and actors; the settings window makes its definition", () => {
  const fresh = newBoard();
  assert.equal(fresh.id, null);
  assert.deepEqual(fresh.columns, defaultBoard().columns);
  assert.ok(fresh.actors.some((actor) => actor.id === "pm"), "every default actor, as board.js gives them");
  const workflows = Object.fromEntries(fresh.actors.filter((actor) => actor.kind === "team").map((actor) => [actor.id, `wf-${actor.id}`]));
  const values = { name: " Mine ", columnNames: { todo: "Ready", backlog: "" }, workflows, humanInTheLoop: false, reviewLimit: "3", retryLimit: "", folder: " /tmp/x " };
  const made = boardFromSettings(fresh, values);
  assert.equal(made.name, "Mine");
  assert.equal(made.columns.find((column) => column.id === "todo").name, "Ready");
  assert.equal(made.columns.find((column) => column.id === "backlog").name, "Backlog", "an emptied name falls back to the role's");
  assert.deepEqual(made.columns.map((column) => column.role), fresh.columns.map((column) => column.role), "the roles are fixed");
  assert.deepEqual(made.settings, { humanInTheLoop: false, reviewLimit: 3, retryLimit: null, concurrency: 2 });
  assert.equal(made.source.folder, "/tmp/x");
  assert.equal(made.actors.find((actor) => actor.id === "developer").workflowId, "wf-developer");
  assert.deepEqual(normalizeBoard(made).problems, []);
  assert.equal(boardFromSettings(fresh, { ...values, retryLimit: "2" }).settings.retryLimit, 2);
  assert.equal(boardFromSettings(fresh, { ...values, reviewLimit: "x" }).settings.reviewLimit, "x", "left for the rules to refuse");
});

test("a predefined board's settings window sends only settings, source, and workflows", () => {
  const b = { ...board(), builtin: true, folder: ["LittleWhale"] };
  const body = settingsFrom(b, { workflows: { developer: "wf-other" }, humanInTheLoop: true, reviewLimit: "5", retryLimit: "", folder: "/repo" });
  assert.deepEqual(body, { settings: { humanInTheLoop: true, reviewLimit: 5, retryLimit: null }, source: { ...b.source, folder: "/repo" }, workflows: { developer: "wf-other" } });
});

test("a team whose workflow select is left empty sends no workflow: null in a definition, left out of a predefined board's settings", () => {
  const fresh = newBoard();
  const made = boardFromSettings(fresh, { workflows: { developer: "" }, humanInTheLoop: true, reviewLimit: "5", retryLimit: "", folder: "" });
  assert.equal(made.actors.find((actor) => actor.id === "developer").workflowId, null);
  const b = { ...board(), builtin: true, folder: ["LittleWhale"] };
  const body = settingsFrom(b, { workflows: { developer: "", qa: "wf-qa2" }, humanInTheLoop: true, reviewLimit: "5", retryLimit: "", folder: "/repo" });
  assert.deepEqual(body.workflows, { qa: "wf-qa2" });
});

test("a pump that reports the board paused shows it paused, whatever the state read before said", () => {
  const b = board();
  assert.equal(statusLine(b, { ...emptyState(), paused: false }, { running: null, waiting: null, paused: true, problem: null }).kind, "paused");
});

test("every return the rules let the person make asks for the note they require", () => {
  const b = board();
  const state = play(b, emptyState(), story(), { type: "move", actor: "human", ticket: "T-1", column: "refinement" });
  const returns = ticketActions(b, state, state.tickets[0]).filter((entry) => entry.action === "return");
  assert.ok(returns.length > 0);
  assert.ok(returns.every((entry) => entry.note === true));
});

test("the model step: the board shows once nothing lacks a model, a new lacking workflow redraws the step, fewer only trims it", () => {
  const lack = (...ids) => ids.map((id) => ({ workflow: { id }, teams: [] }));
  assert.equal(gateChange(null, []), "board");
  assert.equal(gateChange(["a"], []), "board");
  assert.equal(gateChange(null, lack("a")), "draw");
  assert.equal(gateChange(["a", "b"], lack("b")), "trim");
  assert.equal(gateChange(["a", "b"], lack("a", "b")), "trim");
  assert.equal(gateChange(["a"], lack("a", "c")), "draw");
});

// The spec (spec-notes "Human in the loop"): in User review the person has two options and no others, and may add a
// note. The rule is board.js's; the menu shows what it allows.
test("in User review, the person's menu offers only Approve, Reject, and a note", () => {
  const b = board();
  const state = play(b, emptyState(), story(), { type: "move", actor: "human", ticket: "T-1", column: "user-review" });
  const actions = new Set(ticketActions(b, state, state.tickets[0]).map((entry) => entry.action));
  assert.deepEqual([...actions].toSorted(), ["note", "user-approve", "user-reject"]);
});

test("the status line shows a work folder being set up, and each item passed over with why, one line each", () => {
  const b = board();
  const state = emptyState();
  const idle = { running: null, waiting: null, paused: false, problem: null, blocked: [], setup: null };
  assert.deepEqual(statusLine(b, state, { ...idle, setup: { ticket: "T-4", folder: "/home/boards/b1/work/T-4", since: AT } }), { kind: "running", text: "Setting up the work folder of T-4…", run: null });
  const blocked = [
    { ticket: "T-4", reason: "the board could not set up the work folder /w/T-4: The setup command \"npm run setup\" ended with exit code 1. Its last lines: npm ERR!\n  missing script" },
    { ticket: null, reason: "the board could not make the place a call works in: locked" },
  ];
  assert.deepEqual(statusLine(b, state, { ...idle, blocked }), {
    kind: "blocked",
    text: "Nothing can run now: the place of each call could not be made.",
    run: null,
    details: [
      "T-4 waits: the board could not set up the work folder /w/T-4: The setup command \"npm run setup\" ended with exit code 1. Its last lines: npm ERR! missing script",
      "An idle call waits: the board could not make the place a call works in: locked",
    ],
  });
  // While another call runs, what was passed over is said under it.
  const running = statusLine(b, state, { ...idle, blocked: blocked.slice(0, 1), running: { run: "r1", ticket: "T-5", actor: "developer" } });
  assert.equal(running.text, "Running: Developer on T-5.");
  assert.equal(running.details.length, 1);
});

test("with nothing to run and open tickets left, the status line says what each waits for", () => {
  const b = board();
  const idle = { running: null, waiting: null, paused: false, problem: null, blocked: [], setup: null };
  let state = play(b, emptyState(), story("Galaxy"), { type: "take", ticket: "T-1", actor: "viability" }, { type: "advance", ticket: "T-1", actor: "viability" }, { type: "take", ticket: "T-1", actor: "architect" });
  state = play(b, state,
    { type: "create", actor: "architect", working: "T-1", ticketType: "qa", title: "Play it" },
    { type: "create", actor: "architect", working: "T-1", ticketType: "qa", title: "Play it again" },
    { type: "create", actor: "architect", working: "T-1", ticketType: "design", title: "Look", dependsOn: ["T-2", "T-3"] },
    { type: "advance", ticket: "T-1", actor: "architect" },
    { type: "take", ticket: "T-2", actor: "qa" },
  );
  assert.deepEqual(statusLine(b, state, idle), {
    kind: "idle", text: "Nothing can run now.", run: null,
    details: ["T-1 waits for the tickets under it: T-2, T-3, and T-4.", "T-4 waits for T-2 and T-3."],
  });
  assert.deepEqual(statusLine(b, emptyState(), idle), { kind: "idle", text: "Nothing to do now.", run: null });
});

test("the model step puts one field for every team first when more than one workflow lacks a model", () => {
  const lacking = [{ workflow: { id: "wf-a", name: "A" }, teams: ["Architect"] }, { workflow: { id: "wf-b", name: "B" }, teams: ["Developer", "QA"] }];
  assert.deepEqual(modelGate(lacking), {
    every: { label: "Model for every team", note: "Kept for every workflow listed below, at once: Architect, Developer, and QA. Choose a model under a workflow to give it another.", workflows: ["wf-a", "wf-b"] },
    each: lacking,
  });
  assert.deepEqual(modelGate(lacking.slice(0, 1)), { every: null, each: lacking.slice(0, 1) });
});

test("the field for every team keeps its model only for the workflows that lack one when it is chosen", () => {
  const b = board();
  const needs = (workflow) => Boolean(workflow.needsModel) && !workflow.options?.model;
  const teams = [...new Set(b.actors.filter((actor) => actor.kind === "team").map((actor) => actor.workflowId))];
  const workflows = teams.map((id) => ({ id, name: id, needsModel: true, options: {} }));
  assert.deepEqual(everyTeamModel(b, workflows, needs), teams);
  // A model was chosen for the developer's workflow meanwhile: it is not overwritten, nor named in the field's note.
  const chosen = workflows.map((workflow) => (workflow.id === "wf-developer" ? { ...workflow, options: { model: { modelId: "m" } } } : workflow));
  assert.deepEqual(everyTeamModel(b, chosen, needs), teams.filter((id) => id !== "wf-developer"));
  const { every } = modelGate(teamsLackingModel(b, chosen, needs).lacking);
  assert.ok(!every.workflows.includes("wf-developer"));
  assert.doesNotMatch(every.note, /Developer/);
  assert.deepEqual(everyTeamModel(b, workflows.map((workflow) => ({ ...workflow, options: { model: { modelId: "m" } } })), needs), []);
});

test("a note a ticket was reopened with is shown as such", () => {
  assert.equal(noteView(board(), { at: AT, actor: "human", kind: "reopen", text: "Again." }).kind, "Reopened");
});

test("the settings window's setup command goes into the board's source with its directory, trimmed; left out, the board's stays", () => {
  const fresh = newBoard();
  const values = { workflows: {}, humanInTheLoop: true, reviewLimit: "5", retryLimit: "", folder: "/repo", setup: "  npm ci  " };
  assert.deepEqual(boardFromSettings(fresh, values).source, { ...fresh.source, folder: "/repo", setup: "npm ci" });
  const b = { ...board(), source: { folder: "/old", base: "", setup: "make deps" }, builtin: true, folder: ["LittleWhale"] };
  assert.deepEqual(settingsFrom(b, values).source, { folder: "/repo", base: "", setup: "npm ci" });
  assert.deepEqual(settingsFrom(b, { ...values, setup: undefined }).source, { folder: "/repo", base: "", setup: "make deps" });
  assert.deepEqual(settingsFrom(b, { ...values, setup: "" }).source, { folder: "/repo", base: "", setup: "" });
});
