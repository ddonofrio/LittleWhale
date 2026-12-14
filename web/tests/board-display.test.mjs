// What the Kanban views show, worked out without a DOM: the columns in order, a card, a board's summary, its status
// line, the moves a card's menu offers, the action a drop or a menu entry sends, the teams that lack a model, a
// ticket's links, notes, and calls, and a board's definition and settings from its settings window.
import assert from "node:assert/strict";
import { test } from "node:test";
import { ACTIONS, DEFAULT_SETTINGS, LIMITS, allowedActions, apply, defaultBoard, emptyState, normalizeBoard, waitsOf } from "../public/board.js";
import {
  ACTION_LABELS, NOT_MADE, actionBody, answerMakeQuestion, askToMake, saveWithFolder, boardFromSettings, boardSummary, callView, cardOf, columnsInOrder, dropAction, gateChange, makeQuestion, newBoard, newTicketAction,
  modelChoices, modelsChanged, modelsDraft, modelsToKeep, noteView, pauseLabel, settingsFrom, statusLine, storyDescription, storyParts, teamsLackingModel, ticketActions, ticketLinks, ticketsByColumn,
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
  assert.deepEqual(statusLine(b, { ...state, paused: false }), { kind: "idle", text: "Not paused.", runs: [] });
  assert.deepEqual(statusLine(b, { ...state, paused: true }), { kind: "paused", text: "Paused: no team is called until you resume it.", runs: [] });
  assert.deepEqual(statusLine(b, { ...state, paused: true, started: false }), { kind: "paused", text: "Not started: no team is called until you start the board.", runs: [] });
  assert.deepEqual([pauseLabel({ paused: true, started: false }), pauseLabel({ paused: false, started: true }), pauseLabel({ paused: true, started: true }), pauseLabel({ paused: true })], ["Start", "Pause", "Resume", "Resume"]);
  const running = { running: [{ run: "r1", ticket: "T-4", actor: "developer" }], waiting: null, paused: false, problem: null };
  assert.deepEqual(statusLine(b, state, running), { kind: "running", text: "Running: Developer on T-4.", runs: [{ run: "r1", label: "Open Developer's run" }] });
  assert.deepEqual(statusLine(b, state, { running: [{ run: "r2", ticket: null, actor: "viability" }] }), { kind: "running", text: "Running: Viability.", runs: [{ run: "r2", label: "Open Viability's run" }] });
  assert.deepEqual(statusLine(b, { ...state, paused: true }, running), { kind: "paused", text: "Paused: the run in progress (Developer on T-4) goes on to its end, then no team is called until you resume it.", runs: [{ run: "r1", label: "Open Developer's run" }] });
  assert.deepEqual(statusLine(b, state, { waiting: { reason: "The provider is down.", until: "2026-12-13T10:05:00.000Z" } }), { kind: "waiting", text: "Waiting: The provider is down.", runs: [], until: "2026-12-13T10:05:00.000Z" });
  assert.deepEqual(statusLine(b, state, { waiting: "The credit ran out." }), { kind: "waiting", text: "Waiting: The credit ran out.", runs: [] });
  assert.deepEqual(statusLine(b, state, { problem: "The folder is not a repository.", running: running.running }), { kind: "problem", text: "The folder is not a repository.", runs: [] });
  assert.deepEqual(statusLine(b, state, { problem: { message: "No workflow." } }), { kind: "problem", text: "No workflow.", runs: [] });
  assert.deepEqual(statusLine(b, state, { running: [], waiting: null, paused: false, problem: null }), { kind: "idle", text: "Nothing to do now.", runs: [] });
});

test("the board shows every call in progress, each with its run to open", () => {
  const b = board();
  const state = emptyState();
  const two = [{ run: "r1", ticket: "T-4", actor: "developer" }, { run: "r2", ticket: "T-7", actor: "qa" }];
  assert.deepEqual(statusLine(b, state, { running: two }), {
    kind: "running",
    text: "Running: Developer on T-4 and QA on T-7.",
    runs: [{ run: "r1", label: "Open Developer's run" }, { run: "r2", label: "Open QA's run" }],
  });
  assert.equal(statusLine(b, { ...state, paused: true }, { running: two }).text, "Paused: the runs in progress (Developer on T-4 and QA on T-7) go on to their end, then no team is called until you resume it.");
  // A work folder being set up holds a slot too, and is said beside the runs.
  const both = statusLine(b, state, { running: two.slice(0, 1), setup: [{ ticket: "T-9", folder: "/w/T-9" }] });
  assert.equal(both.text, "Running: Developer on T-4. Setting up the work folder of T-9…");
  assert.deepEqual(both.runs, [{ run: "r1", label: "Open Developer's run" }]);
});

test("while a slot is free, the status line says under the runs what each open ticket waits for", () => {
  const b = board({ concurrency: 2 });
  const state = play(b, emptyState(), story(), { type: "move", actor: "human", ticket: "T-1", column: "feedback" }, story("Other"));
  const waits = waitsOf(b, state).map((entry) => entry.text);
  assert.ok(waits.length > 0);
  const one = [{ run: "r1", ticket: "T-2", actor: "viability" }];
  assert.deepEqual(statusLine(b, state, { running: one }).details, waits);
  // Every slot taken: nothing is said under the runs but what was passed over.
  assert.equal(statusLine(board({ concurrency: 1 }), state, { running: one }).details, undefined);
});
test("a problem that asks to make the folder a repository says so, with the folder", () => {
  const b = board();
  const line = statusLine(b, emptyState(), { problem: { message: "/repo holds files and is not a git repository. Make it one, or choose another folder.", ask: "make", folder: "/repo" } });
  assert.deepEqual(line, { kind: "problem", text: "/repo holds files and is not a git repository. Make it one, or choose another folder.", runs: [], ask: "make", folder: "/repo" });
});

test("the question before a folder is made a repository says what happens and lists what is there", () => {
  const asked = makeQuestion("/home/me/site", { kind: "files", count: 42, entries: ["index.html", "src"] });
  assert.equal(asked.title, "Make /home/me/site a git repository?");
  assert.equal(asked.text, "It holds 42 files and is not a git repository. The board makes it one, with a first commit of the files that are there, on the branch main, and adds the working rules files it lacks. Everything a .gitignore does not leave out is committed. Nothing is pushed anywhere.");
  assert.deepEqual(asked.items, [{ label: "index.html", detail: "" }, { label: "src", detail: "" }]);
  assert.equal(asked.confirm, "Make it a repository");
  assert.equal(asked.cancel, "Leave it as it is");
  assert.match(makeQuestion("/x", { kind: "files", count: 1, entries: ["a"] }).text, /^It holds 1 file and/);
  assert.match(makeQuestion("/x", { kind: "files", count: 5000, more: true, entries: ["a"] }).text, /^It holds more than 5,000 files and/);
  assert.equal(NOT_MADE, "Not a repository: choose another folder, or make it one.");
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
  // Every action the rules give has a label.
  assert.deepEqual(entries.filter((entry) => entry.label === entry.action).map((entry) => entry.action), []);
});

test("every action of the person has a label of its own, never the action's word", () => {
  for (const action of ACTIONS.filter((name) => !["create", "move", "return"].includes(name))) {
    assert.ok(ACTION_LABELS[action] && ACTION_LABELS[action] !== action, action);
  }
});

test("the person's button says where the ticket goes: back to its creator, or to the team that asked", () => {
  const b = board();
  // A ticket a team created, which the person asks about: it goes back to its creator.
  let state = play(b, emptyState(), story(), { type: "take", ticket: "T-1", actor: "viability" }, { type: "advance", ticket: "T-1", actor: "viability" }, { type: "take", ticket: "T-1", actor: "architect" },
    { type: "create", actor: "architect", working: "T-1", ticketType: "development", title: "Code" });
  const ask = ticketActions(b, state, state.tickets[1]).find((entry) => entry.action === "ask");
  assert.equal(ask.label, "Send back to Architect");
  assert.equal(ask.note, true);
  assert.deepEqual(ask.dialog, { title: "Send back: T-2", text: "Write your questions and your opinion. Architect answers each point and sends it to you again, or cancels it.", field: "Questions and opinion" });
  // In User review, the person sends it back to whoever created it.
  state = play(b, emptyState(), story(), { type: "move", actor: "human", ticket: "T-1", column: "user-review" });
  const back = ticketActions(b, state, state.tickets[0]).find((entry) => entry.action === "user-reject");
  assert.equal(back.label, "Send back to you");
  assert.equal(back.dialog.text, "Write your questions and your opinion. It waits for you in Feedback, where you answer each point and reopen it, or cancel it.");
  // A ticket a team asked the person about: the person's answer is a reopen, and goes back to that team. Who asked is
  // the author of the ticket's last question, which only its notes say.
  state = play(b, emptyState(), story(), { type: "take", ticket: "T-1", actor: "viability" }, { type: "ask", ticket: "T-1", actor: "viability", note: "1. Is it new?" });
  const asked = [{ at: AT, actor: "human", kind: "note", text: "Go." }, { at: AT, actor: "viability", kind: "question", text: "1. Is it new?" }];
  const answer = ticketActions(b, state, state.tickets[0], asked).find((entry) => entry.action === "reopen");
  assert.equal(answer.label, "Answer");
  assert.deepEqual(answer.dialog, { title: "Answer: T-1", text: "Your answer goes back to Viability, which is called on the context it asked from.", field: "Answer" });
  // Without the notes, who asked is not known: a plain reopen that says where the ticket goes.
  const unknown = ticketActions(b, state, state.tickets[0]).find((entry) => entry.action === "reopen");
  assert.equal(unknown.label, "Reopen");
  assert.deepEqual(unknown.dialog, { title: "Reopen: T-1", text: "Your answer sends it back to Backlog.", field: "Answer" });
  // The person sent back their own story from User review: nobody else asked, so the reopen names no team.
  state = play(b, emptyState(), story(), { type: "move", actor: "human", ticket: "T-1", column: "user-review" }, { type: "user-reject", actor: "human", ticket: "T-1", note: "1. Too slow." });
  const own = ticketActions(b, state, state.tickets[0], [{ at: AT, actor: "human", kind: "question", text: "1. Too slow." }]).find((entry) => entry.action === "reopen");
  assert.equal(own.label, "Reopen");
  assert.doesNotMatch(own.dialog.text, /Architect|asked from/);
  // The person asked Architect about a ticket Architect created: the person's reopen names no team either, not the
  // team that takes the ticket next, which asked nothing.
  state = play(b, emptyState(), story(), { type: "take", ticket: "T-1", actor: "viability" }, { type: "advance", ticket: "T-1", actor: "viability" }, { type: "take", ticket: "T-1", actor: "architect" },
    { type: "create", actor: "architect", working: "T-1", ticketType: "development", title: "Code" }, { type: "ask", actor: "human", ticket: "T-2", note: "1. Which part?" });
  const mine = ticketActions(b, state, state.tickets[1], [{ at: AT, actor: "human", kind: "question", text: "1. Which part?" }]).find((entry) => entry.action === "reopen");
  assert.equal(mine.label, "Reopen");
  assert.doesNotMatch(mine.dialog.text, /Developer|asked from/);
  // From Resolved, a reopen is a reopen.
  state = play(b, emptyState(), story(), { type: "move", actor: "human", ticket: "T-1", column: "resolved" });
  assert.equal(ticketActions(b, state, state.tickets[0]).find((entry) => entry.action === "reopen").label, "Reopen");
});

test("in User review, Approve and Send back come first, and Send back asks for a note", () => {
  const b = board();
  const state = play(b, emptyState(), story(), { type: "move", actor: "human", ticket: "T-1", column: "user-review" });
  const entries = ticketActions(b, state, state.tickets[0]);
  assert.deepEqual(entries.slice(0, 2).map((entry) => [entry.action, entry.label, entry.note]), [["user-approve", "Approve", false], ["user-reject", "Send back to you", true]]);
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

test("a new ticket is the person's default: a story in the human's first column, written in its four parts", () => {
  const b = board();
  const parts = { title: " Search ", story: "As a reader, I want to search, so that I find things.", builds: "The search box.", untouched: "The index.", accepted: "Typing a word lists the pages that hold it." };
  assert.deepEqual(newTicketAction(b, parts), {
    action: "create", ticketType: "story", column: "backlog", title: "Search",
    description: "Story: As a reader, I want to search, so that I find things.\nBuilds: The search box.\nNot touched: The index.\nAccepted when: Typing a word lists the pages that hold it.",
  });
  assert.equal(newTicketAction(b, { title: "x", story: " s ", builds: "", untouched: " ", accepted: "a" }).description, "Story: s\nAccepted when: a", "a part left empty is left out");
  assert.equal(apply(b, emptyState(), { at: AT, actor: "human", type: "create", ...newTicketAction(b, { title: "x", story: "s", accepted: "a" }), action: undefined }).refusal, undefined);
});

test("a ticket's four parts are read back from its description, each with its label", () => {
  const text = storyDescription({ story: "As a maintainer, I want X, so that Y.", builds: "The parser.", untouched: "The CLI.", accepted: "A test of X shows Y.\nAnd the docs say so.", evidence: "npm test: 1 failing" });
  assert.equal(text, "Story: As a maintainer, I want X, so that Y.\nBuilds: The parser.\nNot touched: The CLI.\nAccepted when: A test of X shows Y.\nAnd the docs say so.\nEvidence: npm test: 1 failing");
  assert.deepEqual(storyParts(text), {
    before: "",
    parts: [
      { label: "Story", text: "As a maintainer, I want X, so that Y." },
      { label: "Builds", text: "The parser." },
      { label: "Not touched", text: "The CLI." },
      { label: "Accepted when", text: "A test of X shows Y.\nAnd the docs say so." },
      { label: "Evidence", text: "npm test: 1 failing" },
    ],
  });
  assert.deepEqual(storyParts("Free text.\nStory: s"), { before: "Free text.", parts: [{ label: "Story", text: "s" }] });
  assert.deepEqual(storyParts("Only free text."), { before: "Only free text.", parts: [] });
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
  assert.deepEqual(noteView(b, { at: AT, actor: "human", kind: "question", text: "Why?" }), { who: "You", at: AT, kind: "Questions", standsOut: true, text: "Why?" });
  assert.equal(noteView(b, { at: AT, actor: "architect", kind: "return", text: "Back." }).kind, "Returned");
  assert.deepEqual(noteView(b, { at: AT, actor: "system", kind: "system", text: "Tried." }), { who: "The board", at: AT, kind: "Board", standsOut: false, text: "Tried." });
  assert.deepEqual(callView(b, { run: "r1", actor: "qa", start: "resumed", tokens: { input: 12000, output: 345 }, cost: 0.0123, at: AT }),
    { team: "QA", start: "Resumed", tokens: "12,000 in · 345 out", cost: "$0.0123", run: "r1", at: AT });
  assert.equal(callView(b, { run: "r2", actor: "gone", start: "fresh", tokens: { input: 0, output: 0 }, cost: null, at: AT }).cost, "");
  assert.equal(callView(b, { run: "r2", actor: "gone", start: "fresh", tokens: { input: 0, output: 0 }, cost: null, at: AT }).team, "gone");
});

/** The Software development board as GET /api/boards gives it: predefined, its teams' workflows named, the person's folder. */
function predefined() {
  return { ...board({ concurrency: 3 }), id: "1e0a0240-0000-4000-8000-000000000001", name: "Software development", builtin: true, folder: ["LittleWhale"], summary: { tickets: 4 }, source: { folder: "/theirs", setup: "npm ci" } };
}

test("a new board starts from the Software development board's teams and workflows", () => {
  const from = predefined();
  const fresh = newBoard(from);
  assert.equal(fresh.id, null);
  assert.equal(fresh.name, "Software development");
  assert.equal(fresh.builtin, undefined);
  assert.equal(fresh.folder, undefined);
  assert.equal(fresh.summary, undefined);
  assert.deepEqual(fresh.columns, from.columns);
  assert.deepEqual(fresh.actors, from.actors, "its teams with their workflows");
  assert.deepEqual(fresh.settings, from.settings);
  assert.deepEqual(fresh.source, { folder: "", setup: "" }, "no directory or setup command of its own");
  // Without the predefined board, the rules' default definition.
  assert.deepEqual(newBoard(null), defaultBoard());
});

test("the settings window gives a new board every setting a predefined board has", () => {
  const from = predefined();
  const fresh = newBoard(from);
  const values = { name: " Mine ", columnNames: { todo: "Ready", backlog: "" }, workflows: {}, humanInTheLoop: false, reviewLimit: "3", retryLimit: "", concurrency: "4", folder: " /tmp/x ", setup: "" };
  const made = boardFromSettings(fresh, values);
  assert.deepEqual(Object.keys(made.settings).toSorted(), Object.keys(from.settings).toSorted());
  assert.deepEqual(Object.keys(made.settings).toSorted(), Object.keys(DEFAULT_SETTINGS).toSorted());
  assert.deepEqual(made.settings, { humanInTheLoop: false, reviewLimit: 3, retryLimit: null, concurrency: 4 });
  assert.equal(made.name, "Mine");
  assert.equal(made.columns.find((column) => column.id === "todo").name, "Ready");
  assert.equal(made.columns.find((column) => column.id === "backlog").name, "Backlog", "an emptied name falls back to the role's");
  assert.deepEqual(made.columns.map((column) => column.role), fresh.columns.map((column) => column.role), "the roles are fixed");
  assert.equal(made.source.folder, "/tmp/x");
  assert.equal(made.actors.find((actor) => actor.id === "developer").workflowId, "wf-developer", "a team keeps the predefined board's workflow");
  assert.deepEqual(Object.keys(made).toSorted(), Object.keys(defaultBoard()).toSorted(), "the definition has every field, and nothing of the predefined board's listing");
  assert.deepEqual(normalizeBoard(made).problems, []);
  assert.equal(boardFromSettings(fresh, { ...values, retryLimit: "2" }).settings.retryLimit, 2);
  assert.equal(boardFromSettings(fresh, { ...values, reviewLimit: "x" }).settings.reviewLimit, "x", "left for the rules to refuse");
});

test("how many teams a board has at work at once is a setting from 1 to the rules' maximum, refused past it", () => {
  const fresh = newBoard(predefined());
  const base = { workflows: {}, humanInTheLoop: true, reviewLimit: "5", retryLimit: "", folder: "/repo" };
  assert.equal(boardFromSettings(fresh, { ...base, concurrency: "1" }).settings.concurrency, 1);
  assert.equal(boardFromSettings(fresh, { ...base, concurrency: String(LIMITS.concurrency) }).settings.concurrency, LIMITS.concurrency);
  assert.ok(normalizeBoard(boardFromSettings(fresh, { ...base, concurrency: String(LIMITS.concurrency + 1) })).problems.length > 0);
  assert.ok(normalizeBoard(boardFromSettings(fresh, { ...base, concurrency: "0" })).problems.length > 0);
  assert.equal(boardFromSettings(newBoard(null), { ...base, concurrency: "" }).settings.concurrency, DEFAULT_SETTINGS.concurrency, "left empty: two by default");
  assert.equal(DEFAULT_SETTINGS.concurrency, 2);
});
test("a predefined board's settings window sends only settings, source, and workflows", () => {
  const b = { ...board(), builtin: true, folder: ["LittleWhale"] };
  const body = settingsFrom(b, { workflows: { developer: "wf-other" }, humanInTheLoop: true, reviewLimit: "5", retryLimit: "", concurrency: "3", folder: "/repo" });
  assert.deepEqual(body, { settings: { humanInTheLoop: true, reviewLimit: 5, retryLimit: null, concurrency: 3 }, source: { ...b.source, folder: "/repo" }, workflows: { developer: "wf-other" } });
});

test("a team whose workflow select is left empty sends no workflow: null in a definition, left out of a predefined board's settings", () => {
  const fresh = newBoard(predefined());
  const made = boardFromSettings(fresh, { workflows: { developer: "" }, humanInTheLoop: true, reviewLimit: "5", retryLimit: "", folder: "" });
  assert.equal(made.actors.find((actor) => actor.id === "developer").workflowId, null);
  const b = { ...board(), builtin: true, folder: ["LittleWhale"] };
  const body = settingsFrom(b, { workflows: { developer: "", qa: "wf-qa2" }, humanInTheLoop: true, reviewLimit: "5", retryLimit: "", folder: "/repo" });
  assert.deepEqual(body.workflows, { qa: "wf-qa2" });
});

test("a pump that reports the board paused shows it paused, whatever the state read before said", () => {
  const b = board();
  assert.equal(statusLine(b, { ...emptyState(), paused: false }, { running: [], waiting: null, paused: true, problem: null }).kind, "paused");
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
test("in User review, the person's menu offers only Approve, Send back, and a note", () => {
  const b = board();
  const state = play(b, emptyState(), story(), { type: "move", actor: "human", ticket: "T-1", column: "user-review" });
  const actions = new Set(ticketActions(b, state, state.tickets[0]).map((entry) => entry.action));
  assert.deepEqual([...actions].toSorted(), ["note", "user-approve", "user-reject"]);
});

test("the status line shows a work folder being set up, and each item passed over with why, one line each", () => {
  const b = board();
  const state = emptyState();
  const idle = { running: [], waiting: null, paused: false, problem: null, blocked: [], setup: [] };
  assert.deepEqual(statusLine(b, state, { ...idle, setup: [{ ticket: "T-4", folder: "/home/boards/b1/work/T-4", since: AT }] }), { kind: "running", text: "Setting up the work folder of T-4…", runs: [] });
  const blocked = [
    { ticket: "T-4", reason: "the board could not set up the work folder /w/T-4: The setup command \"npm run setup\" ended with exit code 1. Its last lines: npm ERR!\n  missing script" },
    { ticket: null, reason: "the board could not make the place a call works in: locked" },
  ];
  assert.deepEqual(statusLine(b, state, { ...idle, blocked }), {
    kind: "blocked",
    text: "Nothing can run now: the place of each call could not be made.",
    runs: [],
    details: [
      "T-4 waits: the board could not set up the work folder /w/T-4: The setup command \"npm run setup\" ended with exit code 1. Its last lines: npm ERR! missing script",
      "An idle call waits: the board could not make the place a call works in: locked",
    ],
  });
  // While another call runs, what was passed over is said under it.
  const running = statusLine(b, state, { ...idle, blocked: blocked.slice(0, 1), running: [{ run: "r1", ticket: "T-5", actor: "developer" }] });
  assert.equal(running.text, "Running: Developer on T-5.");
  assert.equal(running.details.length, 1);
});

test("with nothing to run and open tickets left, the status line says what each waits for", () => {
  const b = board();
  const idle = { running: [], waiting: null, paused: false, problem: null, blocked: [], setup: [] };
  let state = play(b, emptyState(), story("Galaxy"), { type: "take", ticket: "T-1", actor: "viability" }, { type: "advance", ticket: "T-1", actor: "viability" }, { type: "take", ticket: "T-1", actor: "architect" });
  state = play(b, state,
    { type: "create", actor: "architect", working: "T-1", ticketType: "qa", title: "Play it" },
    { type: "create", actor: "architect", working: "T-1", ticketType: "qa", title: "Play it again" },
    { type: "create", actor: "architect", working: "T-1", ticketType: "design", title: "Look", dependsOn: ["T-2", "T-3"] },
    { type: "advance", ticket: "T-1", actor: "architect" },
    { type: "take", ticket: "T-2", actor: "qa" },
  );
  assert.deepEqual(statusLine(b, state, idle), {
    kind: "idle", text: "Nothing can run now.", runs: [],
    details: ["T-1 waits for the tickets under it: T-2, T-3, and T-4.", "T-4 waits for T-2 and T-3."],
  });
  assert.deepEqual(statusLine(b, emptyState(), idle), { kind: "idle", text: "Nothing to do now.", runs: [] });
});

/** A model as a workflow keeps it, by its provider and id. */
const model = (modelId, providerId = "p1") => ({ providerId, modelId, name: modelId, vendor: "V", providerName: "P", effort: null });
const needsOf = (workflow) => Boolean(workflow.needsModel) && !workflow.options?.model;
/** The board's team workflows as GET /api/workflows lists them, every one with agents of no model, `models` their kept models. */
function teamWorkflows(b, models = {}) {
  const ids = [...new Set(b.actors.filter((actor) => actor.kind === "team").map((actor) => actor.workflowId))];
  return ids.map((id) => ({ id, name: id, needsModel: true, agentsWithoutModel: ["Lead"], options: { model: models[id] ?? null } }));
}

test("the gate lists only workflows that lack a model, none overridden", () => {
  const b = board();
  b.actors.find((actor) => actor.id === "qa").workflowId = "wf-developer";
  const workflows = teamWorkflows(b, { "wf-viability": model("m1"), "wf-architect": model("m2") });
  const choices = modelChoices(b, workflows, needsOf);
  assert.equal(choices.top, null, "nothing is chosen for every team yet");
  assert.deepEqual(choices.items.map((item) => [item.workflow.id, item.teams]), [
    ["wf-developer", ["Developer", "QA"]], ["wf-reviewer", ["Peer reviewer"]], ["wf-designer", ["Designer"]], ["wf-security", ["Security"]], ["wf-writer", ["Technical writer"]], ["wf-merger", ["Merger"]],
  ], "one item per workflow, labelled with its teams' names, and none that keeps a model");
  assert.ok(choices.items.every((item) => item.override === false && item.model === null));
  // A workflow whose agents all have a model of their own is not asked about.
  const own = workflows.map((workflow) => (workflow.id === "wf-merger" ? { ...workflow, needsModel: false, agentsWithoutModel: [] } : workflow));
  assert.ok(!modelChoices(b, own, needsOf).items.some((item) => item.workflow.id === "wf-merger"));
  assert.deepEqual(modelChoices(b, teamWorkflows(b, Object.fromEntries(workflows.map((workflow) => [workflow.id, model("m1")]))), needsOf).items, []);
});

test("settings list every team workflow, overridden where its model differs from the most shared one", () => {
  const b = board();
  b.actors.find((actor) => actor.id === "qa").workflowId = "wf-developer";
  const shared = model("shared");
  const workflows = teamWorkflows(b, { "wf-viability": shared, "wf-architect": model("big", "p2"), "wf-developer": shared, "wf-reviewer": { ...shared, effort: "high" }, "wf-designer": model("shared", "p2") });
  const choices = modelChoices(b, workflows, needsOf, { all: true });
  assert.deepEqual(choices.top, shared, "the model kept by most workflows, the same model and provider counted as one");
  assert.deepEqual(choices.items.map((item) => [item.workflow.id, item.override]), [
    ["wf-viability", false], ["wf-architect", true], ["wf-developer", false], ["wf-reviewer", false], ["wf-designer", true], ["wf-security", false], ["wf-writer", false], ["wf-merger", false],
  ], "another model, or the same one from another provider, is overridden; one with no model is not");
  assert.deepEqual(choices.items.find((item) => item.workflow.id === "wf-architect").model, model("big", "p2"));
  assert.deepEqual(choices.items.find((item) => item.workflow.id === "wf-developer").teams, ["Developer", "QA"]);
  // The workflows as chosen in the form: a team moved to another workflow brings it in, and a workflow no team runs goes.
  const moved = { ...b, actors: b.actors.map((actor) => (actor.id === "merger" ? { ...actor, workflowId: "wf-other" } : actor)) };
  const listed = modelChoices(moved, [...workflows, { id: "wf-other", name: "Other", needsModel: false, agentsWithoutModel: ["Helper"], options: { model: null } }], needsOf, { all: true });
  assert.ok(listed.items.some((item) => item.workflow.id === "wf-other" && item.teams.join() === "Merger"));
  assert.ok(!listed.items.some((item) => item.workflow.id === "wf-merger"));
  // Nothing kept anywhere: no model at the top, nothing overridden.
  const none = modelChoices(b, teamWorkflows(b), needsOf, { all: true });
  assert.equal(none.top, null);
  assert.ok(none.items.every((item) => !item.override));
});

test("submit gives the top model to every workflow not overridden", () => {
  const b = board();
  const top = model("top");
  const workflows = teamWorkflows(b, { "wf-architect": model("big", "p2"), "wf-developer": { ...top, effort: "high" } });
  const choices = modelChoices(b, workflows, needsOf, { all: true });
  const own = { "wf-architect": model("big", "p2"), "wf-qa": model("small") };
  const { keep, problems } = modelsToKeep(choices, { top, own });
  assert.deepEqual(problems, []);
  assert.deepEqual(keep, [
    { workflowId: "wf-viability", model: top },
    { workflowId: "wf-reviewer", model: top },
    { workflowId: "wf-qa", model: model("small") },
    { workflowId: "wf-designer", model: top },
    { workflowId: "wf-security", model: top },
    { workflowId: "wf-writer", model: top },
    { workflowId: "wf-merger", model: top },
  ], "an override keeps its own model; a workflow that keeps its model already, its effort with it, is not sent again");
  // In the gate: no model for every team, or an override with none, is said, and nothing is kept.
  const gate = modelChoices(b, teamWorkflows(b), needsOf);
  assert.deepEqual(modelsToKeep(gate, { top: null, own: {} }), { keep: [], problems: ["Choose the model for every team."] });
  assert.deepEqual(modelsToKeep(gate, { top, own: { "wf-qa": null } }), { keep: [], problems: ["Choose a model for QA, or untick Override the model."] });
  // Every workflow overridden, each with its model: the top one is not needed.
  const each = Object.fromEntries(gate.items.map((item) => [item.workflow.id, model("m")]));
  assert.equal(modelsToKeep(gate, { top: null, own: each }).keep.length, gate.items.length);
  // In settings, a workflow that can start without a model may be left with none.
  const optional = modelChoices(b, teamWorkflows(b).map((workflow) => ({ ...workflow, needsModel: false })), needsOf, { all: true });
  assert.deepEqual(modelsToKeep(optional, { top: null, own: {} }), { keep: [], problems: [] });
});

test("drawn again, the models form keeps the choices not kept yet; a model kept since, and a workflow newly listed, show as kept", () => {
  const b = board();
  const shared = model("shared");
  const workflows = teamWorkflows(b, { "wf-viability": shared, "wf-architect": shared, "wf-developer": model("big", "p2") });
  const before = modelChoices(b, workflows, needsOf, { all: true });
  const kept = modelsDraft(before);
  assert.deepEqual(kept.top, shared, "first drawn, the form shows what is kept");
  assert.deepEqual(kept.own["wf-developer"], { override: true, model: model("big", "p2") });
  assert.deepEqual(kept.own["wf-qa"], { override: false, model: null });
  // The person chooses X for every team and Y under Designer, then gives the Merger another workflow.
  const draft = { top: model("x"), own: { ...kept.own, "wf-designer": { override: true, model: model("y") } } };
  const moved = { ...b, actors: b.actors.map((actor) => (actor.id === "merger" ? { ...actor, workflowId: "wf-other" } : actor)) };
  const listed = [...workflows, { id: "wf-other", name: "Other", needsModel: true, agentsWithoutModel: ["Helper"], options: { model: model("z") } }];
  const after = modelChoices(moved, listed, needsOf, { all: true });
  const again = modelsDraft(after, before, draft);
  assert.deepEqual(again.top, model("x"), "the model chosen for every team stays");
  assert.deepEqual(again.own["wf-designer"], { override: true, model: model("y") }, "a ticked box and its model stay");
  assert.deepEqual(again.own["wf-developer"], { override: true, model: model("big", "p2") });
  assert.deepEqual(again.own["wf-other"], { override: true, model: model("z") }, "a workflow newly listed shows as kept");
  assert.equal(again.own["wf-merger"], undefined, "a workflow no team runs is gone");
  // A model kept elsewhere meanwhile, for a workflow the person left as it was, shows: the form does not keep the top model over it.
  const elsewhere = modelChoices(b, workflows.map((workflow) => (workflow.id === "wf-qa" ? { ...workflow, options: { model: model("w") } } : workflow)), needsOf, { all: true });
  const fresh = modelsDraft(elsewhere, before, { ...draft, own: { ...draft.own, "wf-merger": { override: true, model: model("v") } } });
  assert.deepEqual(fresh.own["wf-qa"], { override: true, model: model("w") });
  assert.deepEqual(fresh.own["wf-merger"], { override: true, model: model("v") }, "a choice the person made stays over the new kept state");
  // The top field left as it was follows the most shared model kept now.
  const top = modelsDraft(elsewhere, before, kept);
  assert.deepEqual(top.top, shared);
});

test("the models form holds a change when its top model, a box, or an overridden model differs from what is kept", () => {
  const b = board();
  const shared = model("shared");
  const choices = modelChoices(b, teamWorkflows(b, { "wf-viability": shared, "wf-architect": shared, "wf-developer": model("big", "p2") }), needsOf, { all: true });
  const kept = modelsDraft(choices);
  assert.equal(modelsChanged(choices, kept), false, "as drawn, nothing is changed");
  assert.equal(modelsChanged(choices, { ...kept, top: model("x") }), true);
  assert.equal(modelsChanged(choices, { ...kept, own: { ...kept.own, "wf-qa": { override: true, model: null } } }), true, "a box ticked");
  assert.equal(modelsChanged(choices, { ...kept, own: { ...kept.own, "wf-developer": { override: true, model: model("other") } } }), true);
  assert.equal(modelsChanged(choices, { ...kept, own: { ...kept.own, "wf-qa": { override: false, model: model("unseen") } } }), false, "the model under an unticked box is not used");
  assert.equal(modelsChanged(choices, { ...kept, own: { ...kept.own, "wf-developer": { override: true, model: { ...model("big", "p2"), effort: "high" } } } }), false, "the same model, whatever its effort");
  // In the gate, nothing chosen yet is no change.
  const gate = modelChoices(b, teamWorkflows(b), needsOf);
  assert.equal(modelsChanged(gate, modelsDraft(gate)), false);
});

test("a note a ticket was reopened with is shown as such", () => {
  assert.equal(noteView(board(), { at: AT, actor: "human", kind: "reopen", text: "Again." }).kind, "Reopened");
});

test("the settings window's setup command goes into the board's source with its directory, trimmed; left out, the board's stays", () => {
  const fresh = newBoard(null);
  const values = { workflows: {}, humanInTheLoop: true, reviewLimit: "5", retryLimit: "", folder: "/repo", setup: "  npm ci  " };
  assert.deepEqual(boardFromSettings(fresh, values).source, { ...fresh.source, folder: "/repo", setup: "npm ci" });
  const b = { ...board(), source: { folder: "/old", setup: "make deps" }, builtin: true, folder: ["LittleWhale"] };
  assert.deepEqual(settingsFrom(b, values).source, { folder: "/repo", setup: "npm ci" });
  assert.deepEqual(settingsFrom(b, { ...values, setup: undefined }).source, { folder: "/repo", setup: "make deps" });
  assert.deepEqual(settingsFrom(b, { ...values, setup: "" }).source, { folder: "/repo", setup: "" });
});

/** The folder's dependencies, recording what is called: `inspect` answers `found`, `confirm` the person's yes or no. */
function folderDeps(found, yes = true) {
  const calls = [];
  return {
    calls,
    inspect: async (folder) => (calls.push(["inspect", folder]), found),
    confirm: async (question) => (calls.push(["confirm", question.title]), yes),
    save: async () => (calls.push(["save"]), { ok: true, body: { id: "new-id", name: "Site" } }),
    make: async (id) => (calls.push(["make", id]), null),
  };
}
const FILES = { kind: "files", count: 2, entries: ["index.html", "src"] };

test("a folder is asked about before it is given: git missing stops, a folder with files is a question, any other needs none", async () => {
  let deps = folderDeps({ kind: "no-git", message: "Git is not installed." });
  assert.deepEqual(await askToMake("/site", deps), { error: "Git is not installed." });
  assert.deepEqual(deps.calls, [["inspect", "/site"]]);
  deps = folderDeps({ error: "The folder could not be looked at." });
  assert.deepEqual(await askToMake("/site", deps), { error: "The folder could not be looked at." });
  for (const kind of ["empty", "missing", "repository"]) assert.deepEqual(await askToMake("/site", folderDeps({ kind })), { answer: "none" });
  deps = folderDeps(FILES, false);
  assert.deepEqual(await askToMake("/site", deps), { answer: "no" });
  assert.equal(deps.calls[1][0], "confirm");
  assert.deepEqual(await askToMake("/site", folderDeps(FILES, true)), { answer: "make" });
});

test("a save with a folder: git missing or a no saves nothing, a yes saves then makes the folder, a new board by its new id", async () => {
  let deps = folderDeps({ kind: "no-git", message: "Git is not installed." });
  assert.deepEqual(await saveWithFolder({ folder: "/site", id: "b1", ...deps }), { stop: "Git is not installed." });
  assert.deepEqual(deps.calls.map(([name]) => name), ["inspect"]);
  deps = folderDeps(FILES, false);
  assert.deepEqual(await saveWithFolder({ folder: "/site", id: "b1", ...deps }), { stop: NOT_MADE });
  assert.deepEqual(deps.calls.map(([name]) => name), ["inspect", "confirm"], "nothing saved, nothing made");
  // A new board has no id until it is created: the folder is made by the id the creation answers.
  deps = folderDeps(FILES, true);
  const made = await saveWithFolder({ folder: " /site ", id: null, ...deps });
  assert.equal(made.failure, null);
  assert.deepEqual(deps.calls.map(([name, value]) => (name === "confirm" ? name : value === undefined ? name : `${name} ${value}`)), ["inspect /site", "confirm", "save", "make new-id"]);
  // A folder that needs no question is saved and not made; no folder is not looked at.
  deps = folderDeps({ kind: "repository" });
  await saveWithFolder({ folder: "/site", id: "b1", ...deps });
  assert.deepEqual(deps.calls.map(([name]) => name), ["inspect", "save"]);
  deps = folderDeps(FILES);
  await saveWithFolder({ folder: "  ", id: "b1", ...deps });
  assert.deepEqual(deps.calls.map(([name]) => name), ["save"]);
  // A refused save makes nothing.
  deps = { ...folderDeps(FILES, true), save: async () => ({ ok: false, status: 400, body: { error: "No." } }) };
  assert.equal((await saveWithFolder({ folder: "/site", id: "b1", ...deps })).saved.ok, false);
  assert.ok(!deps.calls.some(([name]) => name === "make"));
});

test("a folder whose making failed is asked about again at the next save, though the board already has it", async () => {
  // The board was saved with the folder and the make failed: its source is the folder, still not a repository.
  const deps = { ...folderDeps(FILES, true), make: async (id) => (deps.calls.push(["make", id]), "Git could not commit.") };
  assert.equal((await saveWithFolder({ folder: "/site", id: "b1", ...deps })).failure, "Git could not commit.");
  deps.calls.length = 0;
  await saveWithFolder({ folder: "/site", id: "b1", ...deps });
  assert.deepEqual(deps.calls.map(([name]) => name), ["inspect", "confirm", "save", "make"]);
});

test("the status line's question: a no says so, a yes makes the folder, and a folder that needs no question now is made all the same", async () => {
  let deps = folderDeps(FILES, false);
  assert.equal(await answerMakeQuestion("/site", "b1", deps), NOT_MADE);
  assert.ok(!deps.calls.some(([name]) => name === "make"));
  deps = folderDeps(FILES, true);
  assert.equal(await answerMakeQuestion("/site", "b1", deps), "");
  assert.deepEqual(deps.calls.at(-1), ["make", "b1"]);
  assert.equal(await answerMakeQuestion("/site", "b1", folderDeps({ kind: "no-git", message: "Git is not installed." })), "Git is not installed.");
  // Made a repository meanwhile: making it again adds the rules it lacks and lets the paused board go on.
  deps = folderDeps({ kind: "repository" });
  assert.equal(await answerMakeQuestion("/site", "b1", deps), "");
  assert.deepEqual(deps.calls.at(-1), ["make", "b1"]);
  deps = { ...folderDeps(FILES, true), make: async () => "Git could not commit." };
  assert.equal(await answerMakeQuestion("/site", "b1", deps), "Git could not commit.");
});
