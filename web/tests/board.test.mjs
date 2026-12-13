// A Kanban board's rules: its definition checked, every action allowed or refused with a sentence, what follows
// by itself, readiness and dependencies, and the queue derived from the tickets.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  ACTIONS, CLOSED, DEFAULT_ACTORS, DEFAULT_COLUMNS, DEFAULT_SETTINGS, LIMITS, REFUSALS, ROLES, SYSTEM_ACTIONS, TYPES,
  WAIT_NOTE, allowedActions, apply, canAct, returnTargets, decide, defaultBoard, dependents, emptyState, isReady, normalizeBoard, waitsOf, workFor, wouldCycle,
} from "../public/board.js";

const AT = "2026-12-13T10:00:00.000Z";
const WORKFLOW = (id) => `wf-${id}`;
const TEAMS = DEFAULT_ACTORS.filter((actor) => actor.kind === "team").map((actor) => actor.id);
const KNOWN = { workflowIds: new Set(TEAMS.map(WORKFLOW)) };

/** The development board: every default actor but the PM, whose part the human plays, with workflows. */
function devBoard({ settings = {}, pm = false, without = [] } = {}) {
  const value = defaultBoard();
  value.id = "dev";
  value.actors = value.actors
    .filter((actor) => (pm || actor.id !== "pm") && !without.includes(actor.id))
    .map((actor) => (actor.kind === "team" ? { ...actor, workflowId: WORKFLOW(actor.id) } : actor));
  value.settings = { ...value.settings, ...settings };
  const { board, problems } = normalizeBoard(value, KNOWN);
  assert.deepEqual(problems, []);
  return board;
}

/** The development board, without the PM, with some actors' fields changed, given as `{ actorId: fields }`. */
function boardWith(changes, settings = {}) {
  const value = defaultBoard();
  value.id = "dev";
  value.actors = value.actors
    .filter((actor) => actor.id !== "pm")
    .map((actor) => ({ ...actor, ...(actor.kind === "team" ? { workflowId: WORKFLOW(actor.id) } : {}), ...(changes[actor.id] ?? {}) }));
  value.settings = { ...value.settings, ...settings };
  const { board, problems } = normalizeBoard(value, KNOWN);
  assert.deepEqual(problems, []);
  return board;
}

/** Applies actions that must be allowed, and answers the last state and every event. */
function run(board, state, ...actions) {
  const events = [];
  for (const action of actions) {
    const result = apply(board, state, { at: AT, ...action });
    assert.equal(result.refusal, undefined, `${action.type} by ${action.actor} was refused: ${result.refusal}`);
    state = result.state;
    events.push(...result.events);
  }
  return { state, events };
}

/** The refusal of an action that must be refused. */
function refusal(board, state, action) {
  const result = apply(board, state, { at: AT, ...action });
  assert.equal(typeof result.refusal, "string", `${action.type} by ${action.actor} was allowed`);
  assert.equal(result.state, undefined);
  return result.refusal;
}

const ticket = (state, id) => state.tickets.find((item) => item.id === id);
const story = (actor = "human", extra = {}) => ({ type: "create", actor, ticketType: "story", title: "Search notes", description: "Find notes by words.", ...extra });

/** A story the architect has broken into a development task T-2 and a QA task T-3 that depends on it; T-1 is in progress. */
function groomed(board = devBoard()) {
  return run(board, emptyState(),
    story(),
    { type: "take", ticket: "T-1", actor: "viability" },
    { type: "advance", ticket: "T-1", actor: "viability", note: "Worth doing." },
    { type: "take", ticket: "T-1", actor: "architect" },
    { type: "create", actor: "architect", working: "T-1", ticketType: "development", title: "Index notes" },
    { type: "create", actor: "architect", working: "T-1", ticketType: "qa", title: "Search end to end", dependsOn: ["T-2"] },
    { type: "advance", ticket: "T-1", actor: "architect" },
  ).state;
}

/** T-2 taken by the developer, given a branch, and advanced: it waits for its peer review T-4. */
function inReview(board = devBoard()) {
  return run(board, groomed(board),
    { type: "take", ticket: "T-2", actor: "developer" },
    { type: "branch", ticket: "T-2", branch: "kanban/dev/T-2" },
    { type: "advance", ticket: "T-2", actor: "developer" },
  ).state;
}

/** T-2 reviewed and approved: resolved, assigned to the architect. */
function resolvedTask(board = devBoard()) {
  return run(board, inReview(board),
    { type: "take", ticket: "T-4", actor: "reviewer" },
    { type: "advance", ticket: "T-4", actor: "reviewer", note: "Clean." },
  ).state;
}

// The definition.

test("the default development board has the ten roles in order, the nine types, and the eleven actors", () => {
  assert.deepEqual(ROLES, ["backlog", "refinement", "todo", "in-progress", "resolved", "user-review", "done", "merged", "feedback", "cancelled"]);
  assert.deepEqual(TYPES, ["story", "development", "issue", "review", "qa", "design", "security", "docs", "merge"]);
  assert.deepEqual(DEFAULT_COLUMNS.map((column) => column.role), ROLES);
  assert.deepEqual(DEFAULT_COLUMNS.map((column) => column.name), ["Backlog", "Refinement", "To do", "In progress", "Resolved", "User review", "Done", "Merged", "Feedback", "Cancelled"]);
  assert.deepEqual(DEFAULT_ACTORS.map((actor) => actor.id), ["human", "viability", "architect", "developer", "reviewer", "qa", "designer", "security", "writer", "merger", "pm"]);
  assert.deepEqual(DEFAULT_SETTINGS, { humanInTheLoop: true, reviewLimit: 5, retryLimit: null, concurrency: 1 });
  assert.deepEqual(CLOSED, ["done", "merged", "cancelled"]);
  assert.equal(DEFAULT_ACTORS.find((actor) => actor.id === "pm").whenIdle, true);
  assert.deepEqual(DEFAULT_ACTORS.find((actor) => actor.id === "developer").takes.map((take) => take.type), ["development", "issue"]);
});

test("the default data is a fresh copy each time, so a board built from it cannot change it", () => {
  const one = defaultBoard();
  one.columns[0].name = "Changed";
  one.actors[0].creates.push("todo");
  assert.equal(defaultBoard().columns[0].name, "Backlog");
  assert.deepEqual(defaultBoard().actors[0].creates, ["backlog"]);
});

test("a board is kept with its columns, actors, settings and source, and the types the machinery knows are always there", () => {
  const board = devBoard({ settings: { reviewLimit: 3 } });
  assert.equal(board.id, "dev");
  assert.equal(board.name, "Software development");
  assert.equal(board.columns.length, 10);
  assert.deepEqual(board.types, TYPES);
  assert.equal(board.settings.reviewLimit, 3);
  assert.deepEqual(board.source, { folder: "", base: "", setup: "" });
  assert.equal(board.actors.find((actor) => actor.id === "developer").workflowId, "wf-developer");
});

test("a board may add ticket types and columns without a role, and a role's column takes the role as its id", () => {
  const value = defaultBoard();
  value.types = ["spike", "story"];
  value.columns = [...value.columns.map((column) => ({ ...column, id: `c-${column.role}` })), { id: "parked", name: "Parked" }];
  value.actors = value.actors.filter((actor) => actor.kind === "human");
  const { board, problems } = normalizeBoard(value);
  assert.deepEqual(problems, []);
  assert.deepEqual(board.types, [...TYPES, "spike"]);
  assert.equal(board.columns[0].id, "backlog");
  assert.deepEqual(board.columns.at(-1), { id: "parked", name: "Parked", role: "none" });
});

test("a board with a role used twice, a missing role, an unknown workflow, or an actor taking a column it does not have is refused with its problems", () => {
  const value = defaultBoard();
  value.columns = value.columns.filter((column) => column.role !== "feedback").map((column) => (column.role === "merged" ? { ...column, role: "done", id: "merged-2" } : column));
  value.actors = value.actors.map((actor) => (actor.kind === "team" ? { ...actor, workflowId: actor.id === "qa" ? "wf-gone" : WORKFLOW(actor.id) } : actor));
  value.actors.find((actor) => actor.id === "writer").takes = [{ column: "review-room", type: "docs", then: "resolved" }];
  const { board, problems } = normalizeBoard(value, KNOWN);
  assert.equal(board, null);
  assert.deepEqual(problems, [
    'The role "done" is given to two columns, "done" and "merged-2". Give each role one column.',
    'No column has the role "merged". Add a column with that role.',
    'No column has the role "feedback". Add a column with that role.',
    'The actor "qa" runs the workflow "wf-gone", which does not exist. Choose one of your workflows.',
    'The actor "writer" takes tickets in "review-room", a column the board does not have. Use one of the roles: backlog, refinement, todo, in-progress, resolved, user-review, done, merged, feedback, cancelled.',
  ]);
});

test("a board needs exactly one human, a workflow for each team, and one actor per column and type it takes", () => {
  const value = defaultBoard();
  value.actors = [
    ...value.actors.filter((actor) => actor.id !== "human"),
    { id: "twin", name: "Twin", kind: "team", workflowId: "wf-x", takes: [{ column: "todo", type: "qa", then: "resolved" }] },
  ];
  const { problems } = normalizeBoard(value);
  assert.ok(problems.includes("The board needs one human actor; it has 0."));
  assert.ok(problems.includes('The team "viability" has no workflow. Choose the workflow it runs.'));
  assert.ok(problems.includes('Both "qa" and "twin" take qa tickets in "todo". Leave one of them.'));
});

test("a malformed board is refused with a sentence", () => {
  assert.deepEqual(normalizeBoard(null), { board: null, problems: ["A board must be an object."] });
  assert.deepEqual(normalizeBoard({ ...defaultBoard(), columns: "x" }).problems, ["A board's columns must be a list."]);
  assert.ok(normalizeBoard({ ...defaultBoard(), name: "x".repeat(LIMITS.name + 1) }).problems.includes(`A board's name has at most ${LIMITS.name} characters.`));
  const settings = normalizeBoard({ ...defaultBoard(), settings: { reviewLimit: 0, retryLimit: 99, concurrency: 2, humanInTheLoop: "yes" } }).problems;
  assert.ok(settings.includes(`The review limit is a whole number from 1 to ${LIMITS.reviewLimit}.`));
  assert.ok(settings.includes(`The retry limit is none, or a whole number from 0 to ${LIMITS.retryLimit}.`));
  assert.ok(settings.includes("A board runs one workflow at a time: its concurrency is 1."));
  assert.ok(settings.includes("Human in the loop is on or off."));
});

test("the retry limit is none by default, meaning no limit, and a board may set none or a whole number from 0 to the limit", () => {
  assert.equal(devBoard().settings.retryLimit, null);
  assert.equal(devBoard({ settings: { retryLimit: 0 } }).settings.retryLimit, 0);
  assert.equal(devBoard({ settings: { retryLimit: LIMITS.retryLimit } }).settings.retryLimit, LIMITS.retryLimit);
  for (const retryLimit of [-1, 1.5, "2", LIMITS.retryLimit + 1]) {
    assert.ok(normalizeBoard({ ...defaultBoard(), settings: { retryLimit } }).problems.includes(`The retry limit is none, or a whole number from 0 to ${LIMITS.retryLimit}.`), String(retryLimit));
  }
});

test("a team creates tickets only in Backlog, Refinement, or To do, takes them only there, and returns them only there", () => {
  const { problems } = normalizeBoard({ ...defaultBoard(), actors: [
    ...defaultBoard().actors.filter((actor) => actor.kind === "human"),
    { id: "rogue", kind: "team", workflowId: "wf-rogue", creates: ["done", "todo"], returnsTo: "resolved", takes: [{ column: "in-progress", type: "qa", then: "resolved" }] },
  ] });
  assert.deepEqual(problems, [
    'The team "rogue" may create tickets only in backlog, refinement, or todo, not in "done".',
    'The team "rogue" may return tickets only to backlog, refinement, or todo, not to "resolved".',
    'The team "rogue" may take tickets only from backlog, refinement, or todo, not from "in-progress".',
  ]);
});

test("a team sends tickets on neither to Merged, User review, nor Cancelled, and to Done only review tickets", () => {
  const value = defaultBoard();
  value.actors = [
    ...value.actors.filter((actor) => actor.kind === "human"),
    { id: "rogue", kind: "team", workflowId: "wf-rogue", takes: ["merged", "user-review", "cancelled", "done"].map((then, index) => ({ column: "todo", type: TYPES[index + 1], then })) },
    { id: "checker", kind: "team", workflowId: "wf-checker", takes: [{ column: "todo", type: "review", then: "done" }] },
  ];
  assert.deepEqual(normalizeBoard(value).problems, [
    'The team "rogue" may not send development tickets on to "merged": a ticket gets there only through the board\'s own steps.',
    'The team "rogue" may not send issue tickets on to "user-review": a ticket gets there only through the board\'s own steps.',
    'The team "rogue" may not send review tickets on to "cancelled": a ticket gets there only through the board\'s own steps.',
    'The team "rogue" may not send qa tickets on to "done": only a review goes straight to Done; the rest goes to Resolved for its creator to approve.',
  ]);
});

// Creating tickets.

test("nobody creates a ticket in In progress or in a closed column, the human included", () => {
  const board = devBoard();
  for (const column of ["in-progress", "done", "merged", "cancelled"]) {
    assert.equal(refusal(board, emptyState(), { type: "create", actor: "human", column, ticketType: "story", title: "x" }), REFUSALS.createClosed(board.columns.find((item) => item.id === column).name));
  }
  assert.equal(REFUSALS.createClosed("Done"), "A ticket cannot be created in Done: a ticket starts open, and gets there through the board's steps. Create it in Backlog or To do.");
});

test("an actor creates a ticket in a column of its own, numbered by the board's counter, with its text in the event", () => {
  const { state, events } = run(devBoard(), emptyState(), story());
  assert.deepEqual(state.counters, { ticket: 1, arrival: 1 });
  assert.deepEqual(ticket(state, "T-1"), {
    id: "T-1", type: "story", title: "Search notes", column: "backlog", creator: "human", assignee: null, parent: null, dependsOn: [],
    arrival: 1, revision: 1, attempts: 0, branch: null, held: null, snapshots: {}, createdAt: AT, updatedAt: AT,
  });
  assert.deepEqual(events, [{ type: "created", at: AT, actor: "human", ticket: "T-1", column: "backlog", description: "Find notes by words." }]);
});

test("a team may not create a ticket in a column that is not its own, and is told where it may", () => {
  const text = refusal(devBoard(), groomed(), { type: "create", actor: "developer", column: "backlog", ticketType: "story", title: "More" });
  assert.equal(text, REFUSALS.cannotCreateHere("Backlog", ["To do"]));
  assert.equal(text, 'You may not create tickets in Backlog. You may create them in: To do.');
  assert.equal(refusal(devBoard(), emptyState(), { type: "create", actor: "viability", ticketType: "story", title: "x" }), "You may not create tickets.");
});

test("a team's ticket goes to its own column when it names none, and the human may create in any column", () => {
  const board = devBoard();
  let { state } = run(board, groomed(board), { type: "create", actor: "developer", ticketType: "development", title: "Split" });
  assert.equal(ticket(state, "T-4").column, "todo");
  ({ state } = run(board, state, { type: "create", actor: "human", column: "resolved", ticketType: "docs", title: "Write it" }));
  assert.equal(ticket(state, "T-5").column, "resolved");
});

test("a team that creates a ticket while working on one gives it that ticket's parent, or the ticket itself when it has none", () => {
  const board = devBoard();
  const state = groomed(board);
  assert.equal(ticket(state, "T-2").parent, "T-1");
  const next = run(board, state,
    { type: "take", ticket: "T-2", actor: "developer" },
    { type: "create", actor: "developer", working: "T-2", ticketType: "development", title: "Extra" },
    { type: "create", actor: "developer", working: "T-2", ticketType: "development", title: "Own", parent: null },
  ).state;
  assert.equal(ticket(next, "T-4").parent, "T-1");
  assert.equal(ticket(next, "T-5").parent, null);
});

test("a ticket needs a known type, a title, and a parent that exists", () => {
  const board = devBoard();
  assert.equal(refusal(board, emptyState(), { type: "create", actor: "human", ticketType: "epic", title: "x" }), REFUSALS.unknownType("epic", board.types));
  assert.equal(refusal(board, emptyState(), { type: "create", actor: "human", ticketType: "story", title: " " }), REFUSALS.needsTitle());
  assert.equal(refusal(board, emptyState(), { type: "create", actor: "human", ticketType: "story", title: "x", parent: "T-9" }), REFUSALS.noTicket("T-9"));
});

test("an action of an actor the board does not have, or of a kind the board does not know, is refused", () => {
  assert.equal(refusal(devBoard(), emptyState(), story("pm")), REFUSALS.noActor("pm"));
  assert.equal(refusal(devBoard(), emptyState(), { type: "fly", actor: "human" }), REFUSALS.unknownAction("fly"));
  assert.equal(refusal(devBoard(), emptyState(), { type: "note", actor: "human", ticket: "T-7", note: "x" }), REFUSALS.noTicket("T-7"));
});

// Dependencies.

test("a dependency on a missing ticket, on itself twice, on a cancelled ticket, or on an ancestor is refused", () => {
  const board = devBoard();
  const state = groomed(board);
  const create = (dependsOn, extra = {}) => ({ type: "create", actor: "architect", working: "T-1", ticketType: "qa", title: "More", dependsOn, ...extra });
  assert.equal(refusal(board, state, create(["T-9"])), REFUSALS.dependencyMissing("T-4", "T-9"));
  // The id the new ticket would get is no ticket yet: a model that guessed it is told there is no such ticket.
  assert.equal(refusal(board, state, create(["T-4"])), REFUSALS.dependencyMissing("T-4", "T-4"));
  assert.equal(REFUSALS.dependencyMissing("T-4", "T-9"), "There is no ticket T-9 on this board, so it cannot be a dependency. Name only tickets that exist, or none.");
  assert.equal(refusal(board, state, create(["T-2", "T-2"])), REFUSALS.dependencyDuplicate("T-2"));
  assert.equal(refusal(board, state, create(["T-1"])), REFUSALS.dependencyAncestor("T-4", "T-1"));
  const cancelled = run(board, state, { type: "cancel", ticket: "T-3", actor: "architect" }).state;
  assert.equal(refusal(board, cancelled, create(["T-3"])), REFUSALS.dependencyCancelled("T-4", "T-3"));
});

test("dependencies may not form a cycle, and a ticket may not depend on itself", () => {
  const state = groomed();
  assert.equal(wouldCycle(state, "T-2", ["T-3"]), true);
  assert.equal(wouldCycle(state, "T-2", ["T-2"]), true);
  assert.equal(wouldCycle(state, "T-3", ["T-2"]), false);
  assert.equal(wouldCycle(state, "T-9", ["T-2"]), false);
});

test("a ticket is ready when every ticket it depends on is in the branch, and not when one is missing or cancelled", () => {
  const board = devBoard();
  let state = groomed(board);
  assert.equal(isReady(state, "T-2"), true);
  assert.equal(isReady(state, ticket(state, "T-3")), false);
  assert.deepEqual(dependents(state, "T-2"), ["T-3"]);
  state = run(board, resolvedTask(board), { type: "approve", ticket: "T-2", actor: "architect" }).state;
  assert.equal(ticket(state, "T-2").column, "done");
  assert.ok(ticket(state, "T-2").branch);
  assert.equal(isReady(state, "T-3"), false, "done with a branch still to merge is not in the branch");
  const waiting = run(board, state, { type: "merge-ticket", ticket: "T-2" }).state;
  const merge = waiting.tickets.find((item) => item.type === "merge" && item.parent === "T-2");
  assert.equal(merge.column, "todo");
  assert.equal(isReady(waiting, "T-3"), false, "done with an open merge ticket is not in the branch");
  const noBranch = structuredClone(state);
  ticket(noBranch, "T-2").branch = null;
  assert.equal(isReady(noBranch, "T-3"), true, "done with nothing to merge is met");
  state = run(board, state, { type: "merge-done", ticket: "T-2" }).state;
  assert.equal(isReady(state, "T-3"), true);
  const missing = structuredClone(state);
  ticket(missing, "T-3").dependsOn = ["T-99"];
  assert.equal(isReady(missing, "T-3"), false);
  // A board saved before cancelling freed dependents may still hold a dependency on a cancelled ticket.
  const cancelled = structuredClone(groomed(board));
  ticket(cancelled, "T-2").column = "cancelled";
  assert.equal(isReady(cancelled, "T-3"), false);
  assert.equal(isReady(state, "T-99"), false);
});

// Take.

test("taking a ticket from To do assigns it and moves it to In progress, keeping its arrival", () => {
  const board = devBoard();
  const before = groomed(board);
  const { state, events } = run(board, before, { type: "take", ticket: "T-2", actor: "developer" });
  const taken = ticket(state, "T-2");
  assert.equal(taken.column, "in-progress");
  assert.equal(taken.assignee, "developer");
  assert.equal(taken.arrival, ticket(before, "T-2").arrival);
  assert.equal(taken.revision, ticket(before, "T-2").revision + 1);
  assert.deepEqual(events.map((event) => event.type), ["moved", "assigned"]);
});

test("taking a ticket in another column assigns it where it is", () => {
  const { state } = run(devBoard(), emptyState(), story(), { type: "take", ticket: "T-1", actor: "viability" });
  assert.equal(ticket(state, "T-1").column, "backlog");
  assert.equal(ticket(state, "T-1").assignee, "viability");
});

test("a ticket can only be taken by an actor whose trigger names it, when it is ready and nobody else has it", () => {
  const board = devBoard();
  const state = groomed(board);
  assert.equal(refusal(board, state, { type: "take", ticket: "T-2", actor: "qa" }), "QA does not take development tickets in To do.");
  assert.equal(refusal(board, state, { type: "take", ticket: "T-3", actor: "qa" }), REFUSALS.notReady(ticket(state, "T-3"), ["T-2"]));
  const taken = run(board, state, { type: "take", ticket: "T-2", actor: "developer" }).state;
  assert.equal(refusal(board, taken, { type: "take", ticket: "T-2", actor: "human" }), "The person does not take development tickets in In progress.");
  assert.equal(apply(board, taken, { type: "take", ticket: "T-2", actor: "developer", at: AT }).refusal, undefined);
});

// Advance and peer review.

test("a worker's advance sends the ticket to its trigger's column, and to its creator when that column is Resolved", () => {
  const board = devBoard({ without: ["reviewer"] });
  const { state } = run(board, groomed(board), { type: "take", ticket: "T-2", actor: "developer" }, { type: "advance", ticket: "T-2", actor: "developer" });
  assert.equal(ticket(state, "T-2").column, "resolved");
  assert.equal(ticket(state, "T-2").assignee, "architect");
  assert.equal(state.tickets.length, 3);
});

test("an advance to a column that is not Resolved leaves the ticket unassigned", () => {
  const { state } = run(devBoard(), emptyState(), story(), { type: "take", ticket: "T-1", actor: "viability" }, { type: "advance", ticket: "T-1", actor: "viability" });
  assert.equal(ticket(state, "T-1").column, "refinement");
  assert.equal(ticket(state, "T-1").assignee, null);
});

test("only the assignee advances a ticket, and the refusal says what the actor may do instead", () => {
  const board = devBoard();
  const state = run(board, groomed(board), { type: "take", ticket: "T-2", actor: "developer" }).state;
  const text = refusal(board, state, { type: "advance", ticket: "T-2", actor: "architect" });
  assert.equal(text, "Only Developer, to whom T-2 is assigned, may advance it. You may instead cancel it or add a note to it.");
  assert.equal(refusal(board, state, { type: "advance", ticket: "T-3", actor: "qa" }), "Only the actor T-3 is assigned to may advance it, and it is assigned to nobody. Leave it to others and go on with your own ticket.");
});

test("a development ticket that advances waits in In progress for a review ticket created under it in To do", () => {
  const state = inReview();
  assert.equal(ticket(state, "T-2").column, "in-progress");
  assert.equal(ticket(state, "T-2").assignee, null);
  const review = ticket(state, "T-4");
  assert.equal(review.type, "review");
  assert.equal(review.parent, "T-2");
  assert.equal(review.column, "todo");
  assert.equal(review.creator, "developer");
  assert.equal(review.title, "Review T-2: Index notes");
});

test("an issue gets a peer review too, and other types do not", () => {
  const board = devBoard();
  let state = run(board, groomed(board), { type: "create", actor: "architect", working: "T-1", ticketType: "issue", title: "Crash" }, { type: "take", ticket: "T-4", actor: "developer" }, { type: "advance", ticket: "T-4", actor: "developer" }).state;
  assert.equal(ticket(state, "T-5").type, "review");
  state = run(board, state, { type: "create", actor: "architect", working: "T-1", ticketType: "docs", title: "Doc" }, { type: "take", ticket: "T-6", actor: "writer" }, { type: "advance", ticket: "T-6", actor: "writer" }).state;
  assert.equal(ticket(state, "T-6").column, "resolved");
  assert.equal(state.tickets.length, 6);
});

test("an approved review is done and sends its ticket on to Resolved, assigned to its creator, with the reviewer's note", () => {
  const board = devBoard();
  const { state, events } = run(board, inReview(board), { type: "take", ticket: "T-4", actor: "reviewer" }, { type: "advance", ticket: "T-4", actor: "reviewer", note: "Clean." });
  assert.equal(ticket(state, "T-4").column, "done");
  assert.equal(ticket(state, "T-4").assignee, null);
  assert.equal(ticket(state, "T-2").column, "resolved");
  assert.equal(ticket(state, "T-2").assignee, "architect");
  const notes = events.filter((event) => event.type === "note").map((event) => [event.ticket, event.note.kind, event.note.text]);
  assert.deepEqual(notes, [["T-4", "approval", "Clean."], ["T-2", "approval", "Peer review T-4 approved: Clean."]]);
});

test("a rejected review is done and returns its ticket to To do, unassigned, with the reviewer's note, for the same team to take again", () => {
  const board = devBoard();
  const { state, events } = run(board, inReview(board), { type: "take", ticket: "T-4", actor: "reviewer" }, { type: "reject", ticket: "T-4", actor: "reviewer", note: "No test for empty input." });
  assert.equal(ticket(state, "T-4").column, "done");
  assert.equal(ticket(state, "T-2").column, "todo");
  assert.equal(ticket(state, "T-2").assignee, null);
  assert.deepEqual(events.filter((event) => event.type === "note").map((event) => [event.ticket, event.note.text]), [["T-4", "No test for empty input."], ["T-2", "Peer review T-4 rejected: No test for empty input."]]);
  assert.deepEqual(workFor(board, state, []).map((item) => [item.ticket, item.actor]), [["T-2", "developer"]]);
});

test("a ticket that is reviewed again gets a new review ticket", () => {
  const board = devBoard();
  const state = run(board, inReview(board),
    { type: "take", ticket: "T-4", actor: "reviewer" }, { type: "reject", ticket: "T-4", actor: "reviewer", note: "Fix it." },
    { type: "take", ticket: "T-2", actor: "developer" }, { type: "advance", ticket: "T-2", actor: "developer" },
  ).state;
  assert.equal(ticket(state, "T-5").type, "review");
  assert.equal(ticket(state, "T-2").column, "in-progress");
});

test("a ticket that waits for its review cannot be advanced again", () => {
  const board = devBoard();
  assert.equal(refusal(board, inReview(board), { type: "advance", ticket: "T-2", actor: "human" }), REFUSALS.noNext(ticket(inReview(board), "T-2")));
});

// Reject, return, reopen.

test("a rejection needs a note, and sends the ticket to Feedback assigned to its creator", () => {
  const board = devBoard();
  const state = run(board, groomed(board), { type: "take", ticket: "T-2", actor: "developer" }).state;
  assert.equal(refusal(board, state, { type: "reject", ticket: "T-2", actor: "developer" }), REFUSALS.needsNote("reject"));
  const next = run(board, state, { type: "reject", ticket: "T-2", actor: "developer", note: "The index already exists." }).state;
  assert.equal(ticket(next, "T-2").column, "feedback");
  assert.equal(ticket(next, "T-2").assignee, "architect");
});

test("only the assignee rejects or returns a ticket", () => {
  const board = devBoard();
  const state = run(board, groomed(board), { type: "take", ticket: "T-2", actor: "developer" }).state;
  assert.match(refusal(board, state, { type: "reject", ticket: "T-2", actor: "qa", note: "x" }), /^Only Developer, to whom T-2 is assigned, may reject it\./);
  assert.match(refusal(board, state, { type: "return", ticket: "T-2", actor: "qa", note: "x" }), /^Only Developer, to whom T-2 is assigned, may return it\./);
});

/** T-2 rejected by the developer: in Feedback, assigned to the architect, its creator. */
function rejectedTask(board = devBoard()) {
  return run(board, groomed(board), { type: "take", ticket: "T-2", actor: "developer" }, { type: "reject", ticket: "T-2", actor: "developer", note: "Unclear." }).state;
}

test("a return needs a note and sends the ticket back, unassigned, to a column where another team takes it", () => {
  const board = devBoard();
  const state = rejectedTask(board);
  assert.equal(refusal(board, state, { type: "return", ticket: "T-2", actor: "architect", column: "todo" }), REFUSALS.needsNote("return"));
  const next = run(board, state, { type: "return", ticket: "T-2", actor: "architect", note: "The developer should try again.", column: "todo" }).state;
  assert.equal(ticket(next, "T-2").column, "todo");
  assert.equal(ticket(next, "T-2").assignee, null);
  assert.deepEqual(workFor(board, next, []).map((item) => [item.ticket, item.actor]), [["T-2", "developer"]]);
});

test("a team returns a ticket no further left than its own column, and never forward", () => {
  const board = boardWith({ architect: { returnsTo: "todo" } });
  const state = rejectedTask(board);
  assert.equal(refusal(board, state, { type: "return", ticket: "T-2", actor: "architect", note: "x", column: "backlog" }), REFUSALS.returnTooFar(ticket(state, "T-2"), "Backlog", "To do"));
  const taken = run(board, groomed(board), { type: "take", ticket: "T-2", actor: "developer" }).state;
  assert.equal(refusal(board, taken, { type: "return", ticket: "T-2", actor: "human", note: "x", column: "feedback" }), REFUSALS.returnForward(ticket(taken, "T-2"), "Feedback"));
});

test("a return to a column where no team takes the ticket is refused, so a ticket is never left where nobody picks it up", () => {
  const board = devBoard();
  const state = rejectedTask(board);
  const t2 = ticket(state, "T-2");
  assert.equal(refusal(board, state, { type: "return", ticket: "T-2", actor: "architect", note: "x", column: "resolved" }), REFUSALS.returnNowhere(t2, "Resolved"));
  assert.equal(refusal(board, state, { type: "return", ticket: "T-2", actor: "architect", note: "x", column: "in-progress" }), REFUSALS.returnNowhere(t2, "In progress"));
  assert.equal(refusal(board, state, { type: "return", ticket: "T-2", actor: "architect", note: "x", column: "done" }), REFUSALS.returnNowhere(t2, "Done"));
  assert.equal(refusal(board, state, { type: "return", ticket: "T-2", actor: "architect", note: "x" }), REFUSALS.returnNowhere(t2, "Backlog"));
  assert.equal(REFUSALS.returnNowhere(t2, "Resolved"), "No team takes development tickets in Resolved, so T-2 would wait there for ever. Reject it with a note, to send it to its creator, instead.");
  const taken = run(board, groomed(board), { type: "take", ticket: "T-2", actor: "developer" }).state;
  assert.equal(refusal(board, taken, { type: "return", ticket: "T-2", actor: "human", note: "x", column: "in-progress" }), REFUSALS.returnNowhere(ticket(taken, "T-2"), "In progress"));
});

test("a team may not return a ticket to a column where it would take the ticket back itself", () => {
  const board = boardWith({ developer: { returnsTo: "todo" }, viability: { returnsTo: "backlog" } });
  const state = run(board, groomed(board), { type: "take", ticket: "T-2", actor: "developer" }).state;
  assert.equal(refusal(board, state, { type: "return", ticket: "T-2", actor: "developer", note: "x" }), REFUSALS.returnToSelf(ticket(state, "T-2"), "To do"));
  assert.equal(REFUSALS.returnToSelf(ticket(state, "T-2"), "To do"), "You take development tickets in To do yourself, so returning T-2 there would give it back to you. Reject it with a note, to send it to its creator, instead.");
  const backlog = run(board, emptyState(), story(), { type: "take", ticket: "T-1", actor: "viability" }).state;
  assert.equal(refusal(board, backlog, { type: "return", ticket: "T-1", actor: "viability", note: "x" }), REFUSALS.returnToSelf(ticket(backlog, "T-1"), "Backlog"));
});

test("a team with no column to return to cannot return a ticket, even to a column it names", () => {
  const board = devBoard();
  const state = run(board, emptyState(), story(), { type: "take", ticket: "T-1", actor: "viability" }).state;
  assert.equal(refusal(board, state, { type: "return", ticket: "T-1", actor: "viability", note: "x" }), REFUSALS.noReturn());
  const qa = run(board, resolvedTask(board), { type: "approve", ticket: "T-2", actor: "architect" }, { type: "merge-done", ticket: "T-2" }, { type: "take", ticket: "T-3", actor: "qa" }).state;
  assert.equal(refusal(board, qa, { type: "return", ticket: "T-3", actor: "qa", note: "x", column: "backlog" }), REFUSALS.noReturn());
  assert.equal(refusal(board, qa, { type: "return", ticket: "T-3", actor: "qa", note: "x", column: "todo" }), REFUSALS.noReturn());
});

test("the default teams that take from To do, and viability, return nothing: they reject to the creator; the architect returns a story to Backlog", () => {
  const returns = Object.fromEntries(DEFAULT_ACTORS.map((actor) => [actor.id, actor.returnsTo]));
  assert.deepEqual(returns, { human: "backlog", viability: null, architect: "backlog", developer: null, reviewer: null, qa: null, designer: null, security: null, writer: null, merger: null, pm: "backlog" });
  const board = devBoard();
  const state = run(board, emptyState(), story(), { type: "take", ticket: "T-1", actor: "viability" }, { type: "advance", ticket: "T-1", actor: "viability" }, { type: "take", ticket: "T-1", actor: "architect" }).state;
  const back = run(board, state, { type: "return", ticket: "T-1", actor: "architect", note: "Viability should look again: this overlaps search." }).state;
  assert.equal(ticket(back, "T-1").column, "backlog");
  assert.deepEqual(workFor(board, back, []).map((item) => [item.ticket, item.actor]), [["T-1", "viability"]]);
});

test("the creator reopens a ticket in Feedback or Resolved, with a note, to the column it first entered, unassigned", () => {
  const board = devBoard();
  let state = run(board, groomed(board), { type: "take", ticket: "T-2", actor: "developer" }, { type: "reject", ticket: "T-2", actor: "developer", note: "Unclear." }).state;
  assert.equal(refusal(board, state, { type: "reopen", ticket: "T-2", actor: "architect" }), REFUSALS.needsNote("reopen"));
  state = run(board, state, { type: "reopen", ticket: "T-2", actor: "architect", note: "Use the existing index." }).state;
  assert.equal(ticket(state, "T-2").column, "todo");
  assert.equal(ticket(state, "T-2").assignee, null);
  const rejected = run(board, emptyState(), story(), { type: "take", ticket: "T-1", actor: "viability" }, { type: "reject", ticket: "T-1", actor: "viability", note: "Exists elsewhere." }, { type: "reopen", ticket: "T-1", actor: "human", note: "Ours differs." }).state;
  assert.equal(ticket(rejected, "T-1").column, "backlog");
});

test("a ticket that is not in Feedback or Resolved cannot be reopened", () => {
  const board = devBoard();
  const state = groomed(board);
  assert.equal(refusal(board, state, { type: "reopen", ticket: "T-2", actor: "architect", note: "x" }), "T-2 is in To do; it can be reopened only from Resolved or Feedback. You may instead cancel it or add a note to it.");
});

test("only the creator reopens, approves, or cancels a ticket", () => {
  const board = devBoard();
  const state = resolvedTask(board);
  assert.equal(refusal(board, state, { type: "approve", ticket: "T-2", actor: "developer" }), "Only Architect, who created T-2, may approve it. Leave it to others and go on with your own ticket.");
  assert.match(refusal(board, state, { type: "cancel", ticket: "T-2", actor: "developer" }), /^Only Architect, who created T-2, may cancel it\./);
  assert.match(refusal(board, state, { type: "reopen", ticket: "T-2", actor: "developer", note: "x" }), /^Only Architect, who created T-2, may reopen it\./);
});

// Approve, Done, merges.

test("the creator approves a resolved ticket with a parent: it is done, and a ticket with a branch asks for its merge into its parent's branch", () => {
  const board = devBoard();
  const before = run(board, resolvedTask(board), { type: "branch", ticket: "T-1", branch: "kanban/dev/T-1" }).state;
  const { state, events } = run(board, before, { type: "approve", ticket: "T-2", actor: "architect", note: "As designed." });
  assert.equal(ticket(state, "T-2").column, "done");
  assert.equal(ticket(state, "T-2").assignee, null);
  assert.deepEqual(events.find((event) => event.type === "merge"), { type: "merge", at: AT, actor: "architect", ticket: "T-2", branch: "kanban/dev/T-2", into: "kanban/dev/T-1" });
  assert.deepEqual(events.find((event) => event.type === "note").note, { at: AT, actor: "architect", kind: "approval", text: "As designed." });
});

test("a ticket can be approved only from Resolved", () => {
  const board = devBoard();
  assert.equal(refusal(board, groomed(board), { type: "approve", ticket: "T-2", actor: "architect" }), "T-2 is in To do; it can be approved only from Resolved. You may instead cancel it or add a note to it.");
});

test("a fast-forward done by the server makes the ticket merged", () => {
  const board = devBoard();
  const state = run(board, resolvedTask(board), { type: "approve", ticket: "T-2", actor: "architect" }, { type: "merge-done", ticket: "T-2" }).state;
  assert.equal(ticket(state, "T-2").column, "merged");
  assert.equal(refusal(board, groomed(board), { type: "merge-done", ticket: "T-2" }), REFUSALS.notDone(ticket(groomed(board), "T-2")));
});

test("a merge that is not a fast-forward becomes a merge ticket under the ticket, and the ticket is merged when that ticket is done", () => {
  const board = devBoard();
  let state = run(board, resolvedTask(board), { type: "approve", ticket: "T-2", actor: "architect" }, { type: "merge-ticket", ticket: "T-2" }).state;
  const merge = ticket(state, "T-5");
  assert.deepEqual([merge.type, merge.parent, merge.column, merge.creator, merge.title], ["merge", "T-2", "todo", "architect", "Merge T-2: Index notes"]);
  assert.equal(refusal(board, state, { type: "merge-ticket", ticket: "T-2" }), REFUSALS.mergeOpen(ticket(state, "T-2"), "T-5"));
  const { state: after, events } = run(board, state,
    { type: "take", ticket: "T-5", actor: "merger" }, { type: "branch", ticket: "T-5", branch: "kanban/dev/T-5" }, { type: "advance", ticket: "T-5", actor: "merger" },
    { type: "approve", ticket: "T-5", actor: "architect" },
  );
  assert.equal(ticket(after, "T-5").column, "done");
  assert.equal(ticket(after, "T-2").column, "merged");
  assert.equal(events.filter((event) => event.type === "merge").length, 0);
});

test("with the human in the loop, a ticket with no parent approved by its creator goes to User review, held and assigned to the human, and the creator is told", () => {
  const board = devBoard({ pm: true });
  const state = run(board, emptyState(), story("pm"), { type: "move", ticket: "T-1", actor: "human", column: "resolved" }).state;
  assert.equal(ticket(state, "T-1").assignee, "pm");
  const { state: after, events } = run(board, state, { type: "approve", ticket: "T-1", actor: "pm" });
  assert.equal(ticket(after, "T-1").column, "user-review");
  assert.equal(ticket(after, "T-1").assignee, "human");
  assert.equal(ticket(after, "T-1").held, "user-review");
  assert.deepEqual(events.find((event) => event.type === "told"), { type: "told", at: AT, actor: "pm", ticket: "T-1", to: "pm", text: "T-1 is done for you: the person decides on it now." });
});

test("without the human in the loop, a ticket with no parent approved by its creator is done", () => {
  const board = devBoard({ pm: true, settings: { humanInTheLoop: false } });
  const state = run(board, emptyState(), story("pm"), { type: "move", ticket: "T-1", actor: "human", column: "resolved" }, { type: "approve", ticket: "T-1", actor: "pm" }).state;
  assert.equal(ticket(state, "T-1").column, "done");
});

test("the human approves a ticket in User review to Done, which asks for its merge into the board's branch", () => {
  const board = devBoard({ pm: true });
  const state = run(board, emptyState(), story("pm"), { type: "branch", ticket: "T-1", branch: "kanban/dev/T-1" }, { type: "move", ticket: "T-1", actor: "human", column: "resolved" }, { type: "approve", ticket: "T-1", actor: "pm" }).state;
  const { state: after, events } = run(board, state, { type: "user-approve", ticket: "T-1", actor: "human" });
  assert.equal(ticket(after, "T-1").column, "done");
  assert.equal(ticket(after, "T-1").held, null);
  assert.equal(ticket(after, "T-1").assignee, null);
  assert.equal(events.find((event) => event.type === "merge").into, null);
});

test("the human rejects a ticket in User review with a note, to Feedback assigned to its creator", () => {
  const board = devBoard({ pm: true });
  const state = run(board, emptyState(), story("pm"), { type: "move", ticket: "T-1", actor: "human", column: "resolved" }, { type: "approve", ticket: "T-1", actor: "pm" }).state;
  assert.equal(refusal(board, state, { type: "user-reject", ticket: "T-1", actor: "human" }), REFUSALS.needsNote("reject"));
  const after = run(board, state, { type: "user-reject", ticket: "T-1", actor: "human", note: "Not what I meant." }).state;
  assert.equal(ticket(after, "T-1").column, "feedback");
  assert.equal(ticket(after, "T-1").assignee, "pm");
  assert.equal(ticket(after, "T-1").held, null);
});

test("only the human decides on User review, and only on a ticket there", () => {
  const board = devBoard({ pm: true });
  const state = run(board, emptyState(), story("pm"), { type: "move", ticket: "T-1", actor: "human", column: "resolved" }).state;
  assert.equal(refusal(board, state, { type: "user-approve", ticket: "T-1", actor: "human" }), "T-1 is in Resolved; it can be approved as the person only from User review. You may instead reject it, return it, approve it, reopen it, cancel it, add a note to it, or move it.");
  const held = run(board, state, { type: "approve", ticket: "T-1", actor: "pm" }).state;
  assert.equal(refusal(board, held, { type: "user-approve", ticket: "T-1", actor: "pm" }), REFUSALS.humanOnly("approve it as the person"));
});

// Cancel, note, move.

test("the creator cancels a ticket, and its open children are cancelled with it", () => {
  const board = devBoard();
  const state = run(board, inReview(board), { type: "create", actor: "human", ticketType: "story", title: "Other" }).state;
  const { state: after } = run(board, state, { type: "cancel", ticket: "T-1", actor: "human", note: "Dropped." });
  assert.deepEqual(["T-1", "T-2", "T-3", "T-4", "T-5"].map((id) => ticket(after, id).column), ["cancelled", "cancelled", "cancelled", "cancelled", "backlog"]);
  assert.ok(after.tickets.filter((item) => item.column === "cancelled").every((item) => item.assignee === null));
});

test("cancelling leaves children that are already done as they are", () => {
  const board = devBoard();
  const state = run(board, resolvedTask(board), { type: "approve", ticket: "T-2", actor: "architect" }, { type: "cancel", ticket: "T-1", actor: "human" }).state;
  assert.equal(ticket(state, "T-2").column, "done");
  assert.equal(ticket(state, "T-3").column, "cancelled");
});

test("a closed ticket can only get notes", () => {
  const board = devBoard();
  const state = run(board, groomed(board), { type: "cancel", ticket: "T-2", actor: "architect" }).state;
  assert.equal(refusal(board, state, { type: "cancel", ticket: "T-2", actor: "architect" }), REFUSALS.closed(ticket(state, "T-2"), "Cancelled"));
  assert.equal(apply(board, state, { type: "note", ticket: "T-2", actor: "architect", note: "Why", at: AT }).refusal, undefined);
});

test("the assignee or the creator adds a note, and a worker may add one to its ticket's parent; the kind drift records a drift", () => {
  const board = devBoard();
  const state = run(board, groomed(board), { type: "take", ticket: "T-2", actor: "developer" }).state;
  const { events } = run(board, state,
    { type: "note", ticket: "T-2", actor: "developer", kind: "drift", note: "Used a trie." },
    { type: "note", ticket: "T-1", actor: "developer", note: "The parent learns." },
    { type: "note", ticket: "T-2", actor: "architect", note: "Fine." },
  );
  assert.deepEqual(events.map((event) => [event.ticket, event.note.kind, event.note.actor]), [["T-2", "drift", "developer"], ["T-1", "note", "developer"], ["T-2", "note", "architect"]]);
  assert.match(refusal(board, state, { type: "note", ticket: "T-2", actor: "qa", note: "x" }), /^Only its assignee \(Developer\) or its creator \(Architect\) may add a note to T-2\./);
  assert.equal(refusal(board, state, { type: "note", ticket: "T-2", actor: "developer", note: "x", kind: "system" }), REFUSALS.noteKind("system"));
  assert.equal(refusal(board, state, { type: "note", ticket: "T-2", actor: "developer", note: " " }), REFUSALS.needsNote("note"));
});

test("a note does not move or reassign a ticket, and changes its revision", () => {
  const board = devBoard();
  const state = groomed(board);
  const after = run(board, state, { type: "note", ticket: "T-2", actor: "architect", note: "Hint." }).state;
  assert.deepEqual({ ...ticket(after, "T-2"), revision: 0 }, { ...ticket(state, "T-2"), revision: 0 });
  assert.equal(ticket(after, "T-2").revision, ticket(state, "T-2").revision + 1);
});

test("the human may do anything: advance, reject, approve, cancel, and move a ticket that is not theirs", () => {
  const board = devBoard();
  let state = run(board, groomed(board), { type: "take", ticket: "T-2", actor: "developer" }, { type: "advance", ticket: "T-2", actor: "human" }).state;
  assert.equal(ticket(state, "T-4").type, "review");
  state = run(board, state, { type: "take", ticket: "T-4", actor: "reviewer" }, { type: "reject", ticket: "T-4", actor: "human", note: "I say no." }).state;
  assert.equal(ticket(state, "T-2").column, "todo");
  state = run(board, state, { type: "move", ticket: "T-2", actor: "human", column: "resolved" }, { type: "approve", ticket: "T-2", actor: "human" }).state;
  assert.equal(ticket(state, "T-2").column, "done");
  state = run(board, state, { type: "cancel", ticket: "T-3", actor: "human" }).state;
  assert.equal(ticket(state, "T-3").column, "cancelled");
});

test("only the human moves a ticket by hand, to a column of the board other than its own", () => {
  const board = devBoard();
  const state = groomed(board);
  assert.equal(refusal(board, state, { type: "move", ticket: "T-2", actor: "architect", column: "done" }), REFUSALS.humanOnly("move a ticket by hand"));
  assert.equal(refusal(board, state, { type: "move", ticket: "T-2", actor: "human", column: "attic" }), REFUSALS.noColumn("attic"));
  assert.equal(refusal(board, state, { type: "move", ticket: "T-2", actor: "human", column: "todo" }), REFUSALS.alreadyThere(ticket(state, "T-2"), "To do"));
});

test("the human may not move a ticket to In progress by hand, where nobody would pick it up", () => {
  const board = devBoard();
  const state = groomed(board);
  assert.equal(refusal(board, state, { type: "move", ticket: "T-2", actor: "human", column: "in-progress" }), REFUSALS.moveInProgress(ticket(state, "T-2")));
  assert.equal(REFUSALS.moveInProgress(ticket(state, "T-2")), "A ticket enters In progress when a team takes it, so T-2 cannot be moved there by hand. Move it to the column a team takes it from instead.");
});

test("a ticket moved by hand arrives again: unassigned, or assigned as its new column says, and Done and Cancelled have their effects", () => {
  const board = devBoard();
  let state = run(board, groomed(board), { type: "take", ticket: "T-2", actor: "developer" }, { type: "branch", ticket: "T-2", branch: "b" }).state;
  const arrival = state.counters.arrival;
  let events;
  ({ state } = run(board, state, { type: "move", ticket: "T-2", actor: "human", column: "todo" }));
  assert.equal(ticket(state, "T-2").assignee, null);
  assert.equal(ticket(state, "T-2").arrival, arrival + 1);
  ({ state } = run(board, state, { type: "move", ticket: "T-2", actor: "human", column: "feedback" }));
  assert.equal(ticket(state, "T-2").assignee, "architect");
  ({ state, events } = run(board, state, { type: "move", ticket: "T-2", actor: "human", column: "done" }));
  assert.equal(events.filter((event) => event.type === "merge-waits").length, 1);
  ({ state } = run(board, state, { type: "move", ticket: "T-1", actor: "human", column: "cancelled" }));
  assert.equal(ticket(state, "T-3").column, "cancelled");
});

// What follows by itself.

/** T-2 merged into the story, and the QA ticket T-3 taken by QA: In progress, assigned to it. */
function qaAtWork(board = devBoard()) {
  return run(board, resolvedTask(board), { type: "approve", ticket: "T-2", actor: "architect" }, { type: "merge-done", ticket: "T-2" }, { type: "take", ticket: "T-3", actor: "qa" }).state;
}

/** An issue taken by the developer, peer reviewed, and approved by the reviewer: resolved, back to its filer. */
const fixIssue = (id, review) => [
  { type: "take", ticket: id, actor: "developer" }, { type: "advance", ticket: id, actor: "developer" },
  { type: "take", ticket: review, actor: "reviewer" }, { type: "advance", ticket: review, actor: "reviewer" },
];

test("a team that files an issue while working on a ticket keeps the ticket, In progress, and the ticket now depends on the issue", () => {
  const board = devBoard();
  let state = qaAtWork(board);
  const before = ticket(state, "T-3");
  const { state: after, events } = run(board, state, { type: "create", actor: "qa", working: "T-3", ticketType: "issue", title: "Search misses accents" });
  state = after;
  assert.deepEqual(ticket(state, "T-3").dependsOn, ["T-2", "T-5"]);
  assert.equal(ticket(state, "T-3").column, "in-progress");
  assert.equal(ticket(state, "T-3").assignee, "qa");
  assert.equal(ticket(state, "T-3").arrival, before.arrival, "the run's work on it is not over");
  assert.equal(ticket(state, "T-5").parent, "T-1");
  assert.equal(ticket(state, "T-5").column, "todo");
  assert.ok(events.some((event) => event.type === "dependency" && event.ticket === "T-3"));
  // It goes on: a second issue, a note, and its verdict are all its own still.
  state = run(board, state,
    { type: "create", actor: "qa", working: "T-3", ticketType: "issue", title: "Search misses umlauts" },
    { type: "note", ticket: "T-3", actor: "qa", note: "Checked five things; two failed, filed as T-5 and T-6." },
  ).state;
  assert.deepEqual(ticket(state, "T-3").dependsOn, ["T-2", "T-5", "T-6"]);
  assert.equal(ticket(state, "T-3").assignee, "qa");
});

test("an advance of a ticket whose issues are open sends it back, unassigned, to the column it was taken from, to wait for them", () => {
  const board = devBoard();
  let state = run(board, qaAtWork(board),
    { type: "create", actor: "qa", working: "T-3", ticketType: "issue", title: "Search misses accents" },
    { type: "create", actor: "qa", working: "T-3", ticketType: "issue", title: "Search misses umlauts" },
  ).state;
  const arrival = ticket(state, "T-3").arrival;
  const { state: after, events } = run(board, state, { type: "advance", ticket: "T-3", actor: "qa", note: "Two faults filed." });
  state = after;
  assert.equal(ticket(state, "T-3").column, "todo");
  assert.equal(ticket(state, "T-3").assignee, null);
  assert.ok(ticket(state, "T-3").arrival > arrival);
  assert.ok(!state.tickets.some((item) => item.type === "review" && item.parent === "T-3"), "no review is made of a ticket that waits");
  const notes = events.filter((event) => event.type === "note" && event.ticket === "T-3").map((event) => event.note);
  assert.deepEqual(notes.map((note) => note.kind), ["note", "system"]);
  assert.equal(notes[1].text, WAIT_NOTE(ticket(state, "T-3"), ["T-5", "T-6"], "To do", "QA"));
  assert.deepEqual(notes[1].waits, ["T-5", "T-6"]);
  assert.ok(events.some((event) => event.type === "waits" && event.ticket === "T-3" && event.dependsOn.join() === "T-5,T-6"));
  assert.equal(isReady(state, "T-3"), false);
  assert.deepEqual(workFor(board, state, []).map((item) => item.ticket), ["T-5", "T-6"]);
});

test("a ticket that waited for the issues its team filed comes back to that team once they are in the branch, after the team reviewed each", () => {
  const board = devBoard();
  let state = run(board, qaAtWork(board),
    { type: "create", actor: "qa", working: "T-3", ticketType: "issue", title: "Search misses accents" },
    { type: "advance", ticket: "T-3", actor: "qa" },
    ...fixIssue("T-5", "T-6"),
  ).state;
  // The issue is resolved, back to the team that filed it: its review comes first, before anything is taken.
  assert.equal(ticket(state, "T-5").column, "resolved");
  assert.deepEqual(workFor(board, state, [])[0], { kind: "review", ticket: "T-5", actor: "qa", arrival: ticket(state, "T-5").arrival });
  assert.equal(isReady(state, "T-3"), false);
  state = run(board, state, { type: "approve", ticket: "T-5", actor: "qa" }).state;
  assert.equal(isReady(state, "T-3"), true);
  assert.deepEqual(workFor(board, state, [])[0], { kind: "take", ticket: "T-3", actor: "qa", arrival: ticket(state, "T-3").arrival });
  // Taken again, it is QA's, and its advance with nothing open goes on to its creator as always.
  state = run(board, state, { type: "take", ticket: "T-3", actor: "qa" }, { type: "advance", ticket: "T-3", actor: "qa" }).state;
  assert.equal(ticket(state, "T-3").column, "resolved");
  assert.equal(ticket(state, "T-3").assignee, "architect");
});

test("with a branch, the issue is in the branch only once merged: the ticket waits for the merge, not for the approval", () => {
  const board = devBoard();
  let state = run(board, qaAtWork(board),
    { type: "create", actor: "qa", working: "T-3", ticketType: "issue", title: "Search misses accents" },
    { type: "advance", ticket: "T-3", actor: "qa" },
    { type: "take", ticket: "T-5", actor: "developer" }, { type: "branch", ticket: "T-5", branch: "kanban/T-5-search" }, { type: "advance", ticket: "T-5", actor: "developer" },
    { type: "take", ticket: "T-6", actor: "reviewer" }, { type: "advance", ticket: "T-6", actor: "reviewer" },
    { type: "approve", ticket: "T-5", actor: "qa" },
  ).state;
  assert.equal(ticket(state, "T-5").column, "done");
  assert.equal(isReady(state, "T-3"), false);
  state = run(board, state, { type: "merge-done", ticket: "T-5" }).state;
  assert.equal(isReady(state, "T-3"), true);
});

for (const [team, type] of [["qa", "qa"], ["designer", "design"], ["security", "security"]]) {
  test(`${team} files issues by the same road: its ${type} ticket stays with it, then waits for them when it advances`, () => {
    const board = devBoard();
    let state = run(board, groomed(board), { type: "create", actor: "architect", working: "T-1", ticketType: type, title: `Check ${type}` }).state;
    const id = state.tickets.at(-1).id;
    state = run(board, state, { type: "take", ticket: id, actor: team }, { type: "create", actor: team, working: id, ticketType: "issue", title: "A fault" }).state;
    const issue = state.tickets.at(-1).id;
    assert.deepEqual([ticket(state, id).column, ticket(state, id).assignee], ["in-progress", team]);
    state = run(board, state, { type: "advance", ticket: id, actor: team }).state;
    assert.deepEqual([ticket(state, id).column, ticket(state, id).assignee, ticket(state, id).dependsOn.at(-1)], ["todo", null, issue]);
  });
}

test("a team that ends its call after filing an issue, without a verdict, has made an attempt: the ticket waits for the issue, said as an advance says it, then is tried again", () => {
  const board = devBoard();
  let state = run(board, qaAtWork(board), { type: "create", actor: "qa", working: "T-3", ticketType: "issue", title: "Search misses accents" }).state;
  const { state: after, events } = run(board, state, { type: "attempt", ticket: "T-3", actor: "qa", arrival: ticket(state, "T-3").arrival });
  state = after;
  assert.deepEqual([ticket(state, "T-3").column, ticket(state, "T-3").assignee, ticket(state, "T-3").attempts], ["todo", null, 1]);
  assert.equal(isReady(state, "T-3"), false);
  const notes = events.filter((event) => event.type === "note" && event.ticket === "T-3").map((event) => event.note);
  assert.deepEqual(notes.map((note) => [note.kind, note.text, note.waits]), [["system", WAIT_NOTE(ticket(state, "T-3"), ["T-5"], "To do", "QA"), ["T-5"]]]);
  assert.ok(events.some((event) => event.type === "waits" && event.ticket === "T-3" && event.dependsOn.join() === "T-5"));
  // An attempt on a ticket that waits for nothing goes back with no such note.
  const plain = run(board, qaAtWork(board), { type: "attempt", ticket: "T-3", actor: "qa", arrival: ticket(qaAtWork(board), "T-3").arrival });
  assert.ok(!plain.events.some((event) => event.type === "waits" || event.type === "note"));
  state = run(board, state, ...fixIssue("T-5", "T-6"), { type: "approve", ticket: "T-5", actor: "qa" }).state;
  assert.deepEqual(workFor(board, state, [])[0], { kind: "take", ticket: "T-3", actor: "qa", arrival: ticket(state, "T-3").arrival });
});

test("an issue may not depend on the ticket it is filed from, which will wait for it: the refusal says so", () => {
  const board = devBoard();
  const state = qaAtWork(board);
  assert.equal(refusal(board, state, { type: "create", actor: "qa", working: "T-3", ticketType: "issue", title: "A fault", dependsOn: ["T-3"] }), REFUSALS.issueOnWorking("T-3"));
  assert.match(REFUSALS.issueOnWorking("T-3"), /^T-3 is the ticket you work on: it will wait for the issue you file, so the issue cannot depend on it\. Leave T-3 out of dependsOn/);
});

test("an issue filed without working on a ticket changes no other ticket", () => {
  const board = devBoard();
  const state = groomed(board);
  const after = run(board, state, { type: "create", actor: "architect", ticketType: "issue", title: "Loose" }).state;
  assert.deepEqual(after.tickets.slice(0, 3), state.tickets);
});

test("a story resolves, assigned to its creator, when every child is done, merged, or cancelled and one is not cancelled", () => {
  const board = devBoard();
  let state = run(board, resolvedTask(board), { type: "approve", ticket: "T-2", actor: "architect" }, { type: "merge-done", ticket: "T-2" }).state;
  assert.equal(ticket(state, "T-1").column, "in-progress");
  state = run(board, state, { type: "take", ticket: "T-3", actor: "qa" }, { type: "advance", ticket: "T-3", actor: "qa" }).state;
  assert.equal(ticket(state, "T-1").column, "in-progress");
  state = run(board, state, { type: "approve", ticket: "T-3", actor: "architect" }).state;
  assert.equal(ticket(state, "T-1").column, "resolved");
  assert.equal(ticket(state, "T-1").assignee, "human");
});

test("a story whose children are all cancelled does not resolve: it goes to Feedback for its creator, with a system note", () => {
  const board = devBoard();
  const { state, events } = run(board, groomed(board), { type: "cancel", ticket: "T-2", actor: "architect" }, { type: "cancel", ticket: "T-3", actor: "architect" });
  assert.equal(ticket(state, "T-1").column, "feedback");
  assert.equal(ticket(state, "T-1").assignee, "human");
  assert.deepEqual(events.filter((event) => event.type === "note").map((event) => [event.ticket, event.note.kind, event.note.text]), [
    ["T-3", "system", "T-3 no longer waits for T-2, which was cancelled."],
    ["T-1", "system", "Every ticket under T-1 was cancelled, so nothing is left to finish it. Reopen it or cancel it."],
  ]);
});

test("a ticket that waits for its peer review goes to Feedback for its creator when the review is cancelled", () => {
  const board = devBoard();
  const state = run(board, inReview(board), { type: "cancel", ticket: "T-4", actor: "developer" }).state;
  assert.equal(ticket(state, "T-2").column, "feedback");
  assert.equal(ticket(state, "T-2").assignee, "architect");
});

test("a story does not resolve while a task of it that has a branch waits for its merge, and resolves when the merge ticket is done", () => {
  const board = devBoard();
  let state = run(board, resolvedTask(board),
    { type: "branch", ticket: "T-1", branch: "kanban/dev/T-1" },
    { type: "cancel", ticket: "T-3", actor: "architect" },
    { type: "approve", ticket: "T-2", actor: "architect" },
  ).state;
  assert.equal(ticket(state, "T-2").column, "done");
  assert.equal(ticket(state, "T-1").column, "in-progress");
  state = run(board, state, { type: "merge-ticket", ticket: "T-2" }, { type: "take", ticket: "T-5", actor: "merger" }, { type: "advance", ticket: "T-5", actor: "merger" }).state;
  assert.equal(ticket(state, "T-1").column, "in-progress");
  state = run(board, state, { type: "approve", ticket: "T-5", actor: "architect" }).state;
  assert.equal(ticket(state, "T-2").column, "merged");
  assert.equal(ticket(state, "T-1").column, "resolved");
});

test("a task whose story has no branch yet waits for one, and is merged into it when the story's branch is recorded", () => {
  const board = devBoard();
  const { state, events } = run(board, resolvedTask(board), { type: "approve", ticket: "T-2", actor: "architect" });
  assert.equal(events.filter((event) => event.type === "merge").length, 0);
  assert.deepEqual(events.find((event) => event.type === "merge-waits"), { type: "merge-waits", at: AT, actor: "architect", ticket: "T-2", branch: "kanban/dev/T-2", parent: "T-1" });
  const { events: after } = run(board, state, { type: "branch", ticket: "T-1", branch: "kanban/dev/T-1" });
  assert.deepEqual(after.filter((event) => event.type === "merge"), [{ type: "merge", at: AT, actor: "system", ticket: "T-2", branch: "kanban/dev/T-2", into: "kanban/dev/T-1" }]);
});

test("a ticket whose trigger sends it on to In progress cannot be advanced before it has tickets under it", () => {
  const board = devBoard();
  const state = run(board, emptyState(), story(), { type: "take", ticket: "T-1", actor: "viability" }, { type: "advance", ticket: "T-1", actor: "viability" }, { type: "take", ticket: "T-1", actor: "architect" }).state;
  assert.equal(refusal(board, state, { type: "advance", ticket: "T-1", actor: "architect" }), REFUSALS.noChildren(ticket(state, "T-1")));
  assert.equal(REFUSALS.noChildren(ticket(state, "T-1")), "T-1 has no tickets under it, so nothing would finish it in In progress. Create its tasks first, then advance it.");
  assert.equal(refusal(board, state, { type: "advance", ticket: "T-1", actor: "human" }), REFUSALS.noChildren(ticket(state, "T-1")));
});

test("a story the architect advances after its children are already done resolves at once", () => {
  const board = devBoard();
  const state = run(board, emptyState(),
    story(), { type: "move", ticket: "T-1", actor: "human", column: "refinement" }, { type: "take", ticket: "T-1", actor: "architect" },
    { type: "create", actor: "architect", working: "T-1", ticketType: "docs", title: "Doc" },
    { type: "move", ticket: "T-2", actor: "human", column: "done" },
    { type: "advance", ticket: "T-1", actor: "architect" },
  ).state;
  assert.equal(ticket(state, "T-1").column, "resolved");
});

// Revisions.

test("an action that carries a stale revision is refused, and one with the current revision is allowed", () => {
  const board = devBoard();
  const state = groomed(board);
  const current = ticket(state, "T-2").revision;
  assert.equal(refusal(board, state, { type: "note", ticket: "T-2", actor: "architect", note: "x", revision: current - 1 }), REFUSALS.stale(ticket(state, "T-2"), current - 1));
  assert.equal(REFUSALS.stale(ticket(state, "T-2"), current - 1), `T-2 changed since you read it (revision ${current}, you saw ${current - 1}). Read it again and decide on what it is now.`);
  assert.equal(apply(board, state, { type: "note", ticket: "T-2", actor: "architect", note: "x", revision: current, at: AT }).refusal, undefined);
});

test("an action without a revision is applied as the board stands: the API requires one of the person's requests, and agents act through the server", () => {
  const board = devBoard();
  const state = run(board, groomed(board), { type: "note", ticket: "T-2", actor: "architect", note: "First." }).state;
  assert.equal(apply(board, state, { type: "note", ticket: "T-2", actor: "architect", note: "x", at: AT }).refusal, undefined);
});

test("apply never changes the state it is given", () => {
  const board = devBoard();
  const state = groomed(board);
  const copy = structuredClone(state);
  apply(board, state, { type: "take", ticket: "T-2", actor: "developer", at: AT });
  apply(board, state, { type: "cancel", ticket: "T-1", actor: "human", at: AT });
  assert.deepEqual(state, copy);
});

// The server's own actions.

test("the server records a ticket's branch and an actor's saved context on it", () => {
  const board = devBoard();
  const { state } = run(board, groomed(board), { type: "branch", ticket: "T-2", branch: "kanban/dev/T-2" }, { type: "snapshot", ticket: "T-2", actor: "architect", session: "s-1", run: "r-1" });
  assert.equal(ticket(state, "T-2").branch, "kanban/dev/T-2");
  assert.deepEqual(ticket(state, "T-2").snapshots, { architect: { session: "s-1", run: "r-1" } });
  assert.equal(refusal(board, state, { type: "snapshot", ticket: "T-2", actor: "architect" }), REFUSALS.malformed("snapshot"));
});

test("a call is recorded as an event and changes no machine field", () => {
  const board = devBoard();
  const state = groomed(board);
  const { state: after, events } = run(board, state, { type: "call", ticket: "T-2", actor: "developer", run: "r-1", start: "fresh", tokens: { input: 100, output: 20 }, cost: 0.01 });
  assert.deepEqual(after, state);
  assert.deepEqual(events, [{ type: "call", at: AT, actor: "developer", ticket: "T-2", call: { run: "r-1", actor: "developer", start: "fresh", tokens: { input: 100, output: 20 }, cost: 0.01, at: AT } }]);
  assert.equal(refusal(board, state, { type: "call", ticket: "T-2", actor: "developer", run: "r-1", start: "sideways" }), REFUSALS.malformed("call"));
});

test("a run that ended without a verdict puts the ticket back where it was taken, with a new arrival, and counts an attempt", () => {
  const board = devBoard();
  const state = run(board, groomed(board), { type: "take", ticket: "T-2", actor: "developer" }).state;
  const arrival = ticket(state, "T-2").arrival;
  const after = run(board, state, { type: "attempt", ticket: "T-2", actor: "developer", arrival }).state;
  assert.equal(ticket(after, "T-2").column, "todo");
  assert.equal(ticket(after, "T-2").assignee, null);
  assert.equal(ticket(after, "T-2").attempts, 1);
  assert.ok(ticket(after, "T-2").arrival > arrival);
  assert.deepEqual(workFor(board, after, [{ ticket: "T-2", arrival, actor: "developer", active: false }]).map((item) => item.ticket), ["T-2"]);
});

test("after retryLimit attempts more, the ticket goes to Feedback assigned to its creator, with a system note", () => {
  const board = devBoard({ settings: { retryLimit: 1 } });
  let state = groomed(board);
  let events = [];
  for (let n = 0; n < 2; n++) {
    state = run(board, state, { type: "take", ticket: "T-2", actor: "developer" }).state;
    ({ state, events } = run(board, state, { type: "attempt", ticket: "T-2", actor: "developer", arrival: ticket(state, "T-2").arrival }));
  }
  assert.equal(ticket(state, "T-2").column, "feedback");
  assert.equal(ticket(state, "T-2").assignee, "architect");
  assert.equal(ticket(state, "T-2").attempts, 0);
  assert.deepEqual(events.find((event) => event.type === "note").note, { at: AT, actor: "system", kind: "system", text: "Developer was called 2 times on T-2 and ended without a verdict each time. Read its calls, then reopen the ticket or cancel it." });
});

test("a creator whose reviews keep ending without a verdict hands the ticket to the human", () => {
  const board = devBoard({ settings: { retryLimit: 0 } });
  const state = resolvedTask(board);
  const after = run(board, state, { type: "attempt", ticket: "T-2", actor: "architect", arrival: ticket(state, "T-2").arrival }).state;
  assert.equal(ticket(after, "T-2").column, "feedback");
  assert.equal(ticket(after, "T-2").assignee, "human");
});

test("a creator's review that ended without a verdict is tried again in the same column, still assigned to it", () => {
  const board = devBoard();
  const state = resolvedTask(board);
  const after = run(board, state, { type: "attempt", ticket: "T-2", actor: "architect", arrival: ticket(state, "T-2").arrival }).state;
  assert.equal(ticket(after, "T-2").column, "resolved");
  assert.equal(ticket(after, "T-2").assignee, "architect");
  assert.equal(ticket(after, "T-2").attempts, 1);
});

test("an attempt for a ticket that has moved on since its run started changes nothing", () => {
  const board = devBoard();
  const state = run(board, groomed(board), { type: "take", ticket: "T-2", actor: "developer" }, { type: "advance", ticket: "T-2", actor: "developer" }).state;
  const { state: after, events } = run(board, state, { type: "attempt", ticket: "T-2", actor: "developer", arrival: ticket(state, "T-2").arrival });
  assert.deepEqual(after, state);
  assert.deepEqual(events, []);
});

test("with no retry limit, a ticket is tried again without end: the queue offers it, the pump takes it, and an attempt never sends it to Feedback", () => {
  const board = devBoard();
  let state = groomed(board);
  for (let n = 1; n <= 25; n++) {
    assert.deepEqual(workFor(board, state, []).map((item) => [item.kind, item.ticket]), [["take", "T-2"]]);
    state = run(board, state, { type: "take", ticket: "T-2", actor: "developer" }).state;
    state = run(board, state, { type: "attempt", ticket: "T-2", actor: "developer", arrival: ticket(state, "T-2").arrival }).state;
    assert.equal(ticket(state, "T-2").attempts, n);
    assert.equal(ticket(state, "T-2").column, "todo");
  }
});

test("with no retry limit, a creator's review that keeps ending without a verdict stays with it", () => {
  const board = devBoard();
  let state = resolvedTask(board);
  for (let n = 0; n < 12; n++) state = run(board, state, { type: "attempt", ticket: "T-2", actor: "architect", arrival: ticket(state, "T-2").arrival }).state;
  assert.equal(ticket(state, "T-2").column, "resolved");
  assert.equal(ticket(state, "T-2").assignee, "architect");
});

test("a verdict clears the attempts", () => {
  const board = devBoard();
  let state = run(board, groomed(board), { type: "take", ticket: "T-2", actor: "developer" }).state;
  state = run(board, state, { type: "attempt", ticket: "T-2", actor: "developer", arrival: ticket(state, "T-2").arrival }, { type: "take", ticket: "T-2", actor: "developer" }, { type: "advance", ticket: "T-2", actor: "developer" }).state;
  assert.equal(ticket(state, "T-2").attempts, 0);
});

test("an idle run that ended without creating anything is counted, and the count clears when the actor creates a ticket", () => {
  const board = devBoard({ pm: true });
  let state = run(board, emptyState(), { type: "attempt", ticket: null, actor: "pm" }).state;
  assert.deepEqual(state.idle, { pm: 1 });
  state = run(board, state, story("pm")).state;
  assert.deepEqual(state.idle, {});
});

// The queue.

test("the queue offers tickets an actor takes, ready and unassigned, oldest arrival first", () => {
  const board = devBoard();
  const state = run(board, groomed(board), story(), { type: "create", actor: "architect", working: "T-1", ticketType: "docs", title: "Doc" }).state;
  assert.deepEqual(workFor(board, state, []), [
    { kind: "take", ticket: "T-2", actor: "developer", arrival: ticket(state, "T-2").arrival },
    { kind: "take", ticket: "T-4", actor: "viability", arrival: ticket(state, "T-4").arrival },
    { kind: "take", ticket: "T-5", actor: "writer", arrival: ticket(state, "T-5").arrival },
  ]);
});

test("the queue offers nothing while a run of the board is in progress", () => {
  const board = devBoard();
  assert.deepEqual(workFor(board, groomed(board), [{ ticket: "T-9", arrival: 1, actor: "developer", active: true }]), []);
});

test("the queue leaves out a ticket that already has a run for its arrival, and one assigned to another actor", () => {
  const board = devBoard();
  const state = groomed(board);
  assert.deepEqual(workFor(board, state, [{ ticket: "T-2", arrival: ticket(state, "T-2").arrival, actor: "developer", active: false }]), []);
  const odd = structuredClone(state);
  ticket(odd, "T-2").assignee = "qa";
  assert.deepEqual(workFor(board, odd, []), []);
});

test("a ticket taken but never launched is offered again to the same actor after a restart", () => {
  const board = devBoard();
  const state = run(board, groomed(board), { type: "take", ticket: "T-2", actor: "developer" }).state;
  assert.deepEqual(workFor(board, state, []), [{ kind: "take", ticket: "T-2", actor: "developer", arrival: ticket(state, "T-2").arrival }]);
  assert.deepEqual(workFor(board, JSON.parse(JSON.stringify(state)), []), workFor(board, state, []));
});

test("the queue offers a creator its ticket in Resolved or Feedback to review on its saved context", () => {
  const board = devBoard();
  const state = resolvedTask(board);
  assert.deepEqual(workFor(board, state, [])[0], { kind: "review", ticket: "T-2", actor: "architect", arrival: ticket(state, "T-2").arrival });
  const rejected = run(board, groomed(board), { type: "take", ticket: "T-2", actor: "developer" }, { type: "reject", ticket: "T-2", actor: "developer", note: "x" }).state;
  assert.equal(workFor(board, rejected, [])[0].kind, "review");
});

test("the queue does not offer the human's tickets to anyone", () => {
  const board = devBoard();
  const state = run(board, resolvedTask(board), { type: "approve", ticket: "T-2", actor: "architect" }, { type: "merge-done", ticket: "T-2" }, { type: "take", ticket: "T-3", actor: "qa" }, { type: "advance", ticket: "T-3", actor: "qa" }, { type: "approve", ticket: "T-3", actor: "architect" }).state;
  assert.equal(ticket(state, "T-1").assignee, "human");
  assert.deepEqual(workFor(board, state, []), []);
});

test("an idle trigger fires for a whenIdle actor with no open ticket of its own, after the tickets", () => {
  const board = devBoard({ pm: true });
  assert.deepEqual(workFor(board, emptyState(), []), [{ kind: "idle", ticket: null, actor: "pm", arrival: null }]);
  const state = run(board, emptyState(), story("pm")).state;
  assert.deepEqual(workFor(board, state, []).map((item) => item.kind), ["take"]);
  const human = run(board, emptyState(), story()).state;
  assert.deepEqual(workFor(board, human, []).map((item) => item.kind), ["take", "idle"]);
});

test("a story held in User review is no longer its creator's own, so the idle trigger fires", () => {
  const board = devBoard({ pm: true });
  const state = run(board, emptyState(), story("pm"), { type: "move", ticket: "T-1", actor: "human", column: "resolved" }, { type: "approve", ticket: "T-1", actor: "pm" }).state;
  assert.deepEqual(workFor(board, state, []), [{ kind: "idle", ticket: null, actor: "pm", arrival: null }]);
});

test("with the human in the loop, the idle trigger does not fire while reviewLimit tickets wait in User review", () => {
  const board = devBoard({ pm: true, settings: { reviewLimit: 2 } });
  let state = emptyState();
  for (const id of ["T-1", "T-2"]) state = run(board, state, story("pm"), { type: "move", ticket: id, actor: "human", column: "resolved" }, { type: "approve", ticket: id, actor: "pm" }).state;
  assert.deepEqual(workFor(board, state, []), []);
  const off = devBoard({ pm: true, settings: { reviewLimit: 2, humanInTheLoop: false } });
  assert.equal(workFor(off, state, [])[0].kind, "idle");
});

test("the idle trigger stops after retryLimit idle runs more that created nothing", () => {
  const board = devBoard({ pm: true, settings: { retryLimit: 1 } });
  let state = run(board, emptyState(), { type: "attempt", ticket: null, actor: "pm" }).state;
  assert.equal(workFor(board, state, []).length, 1);
  state = run(board, state, { type: "attempt", ticket: null, actor: "pm" }).state;
  assert.deepEqual(workFor(board, state, []), []);
});

test("with no retry limit, the idle trigger keeps firing after idle runs that created nothing", () => {
  const board = devBoard({ pm: true });
  let state = emptyState();
  for (let n = 0; n < 12; n++) state = run(board, state, { type: "attempt", ticket: null, actor: "pm" }).state;
  assert.deepEqual(workFor(board, state, []), [{ kind: "idle", ticket: null, actor: "pm", arrival: null }]);
});

test("the queue does not offer a ticket tried more than retryLimit times", () => {
  const board = devBoard({ settings: { retryLimit: 2 } });
  const state = structuredClone(groomed(board));
  ticket(state, "T-2").attempts = 3;
  assert.deepEqual(workFor(board, state, []), []);
});

test("the queue gives the same answer after a restart, from the same state and runs", () => {
  const board = devBoard({ pm: true });
  const state = run(board, inReview(board), story("pm")).state;
  const runs = [{ ticket: "T-2", arrival: 3, actor: "developer", active: false }];
  const first = workFor(board, state, runs);
  assert.deepEqual(workFor(board, JSON.parse(JSON.stringify(state)), JSON.parse(JSON.stringify(runs))), first);
  assert.deepEqual(first.map((item) => [item.kind, item.ticket, item.actor]), [["take", "T-4", "reviewer"], ["take", "T-5", "viability"]]);
});

/** The queue as `[kind, ticket]` pairs, in order. */
const queueOf = (board, state, runs = []) => workFor(board, state, runs).map((item) => [item.kind, item.ticket]);
/** A copy of the state where ticket `id` arrived before every other ticket. */
function oldest(state, id) {
  const copy = structuredClone(state);
  ticket(copy, id).arrival = Math.min(...copy.tickets.map((item) => item.arrival)) - 1;
  return copy;
}
/** The human's merge ticket in To do under T-1, as T-<next>. */
const humanMerge = (title = "Merge by hand") => ({ type: "create", actor: "human", ticketType: "merge", title, column: "todo", parent: "T-1" });

test("the queue serves a creator's review before a take of a merge or review ticket that arrived earlier", () => {
  const board = devBoard();
  const state = oldest(run(board, resolvedTask(board), humanMerge()).state, "T-5");
  assert.deepEqual(queueOf(board, state).slice(0, 2), [["review", "T-2"], ["take", "T-5"]]);
});

test("the queue serves a take of a merge or review ticket before a ticket a team already holds that arrived earlier", () => {
  const board = devBoard();
  const state = run(board, groomed(board), { type: "take", ticket: "T-2", actor: "developer" }, humanMerge()).state;
  assert.ok(ticket(state, "T-2").arrival < ticket(state, "T-4").arrival);
  assert.deepEqual(queueOf(board, state), [["take", "T-4"], ["take", "T-2"]]);
});

test("the queue serves a ticket a team already holds before any other take that arrived earlier", () => {
  const board = devBoard();
  const held = run(board, groomed(board), { type: "create", actor: "human", ticketType: "development", title: "Other", column: "todo", parent: "T-1" }, { type: "take", ticket: "T-2", actor: "developer" }).state;
  const state = oldest(held, "T-4");
  assert.equal(ticket(state, "T-2").column, "in-progress");
  assert.deepEqual(queueOf(board, state), [["take", "T-2"], ["take", "T-4"]]);
});

test("the queue serves an issue after a ticket a team already holds and before any other take that arrived earlier", () => {
  const board = devBoard();
  const state = run(board, groomed(board),
    { type: "create", actor: "human", ticketType: "development", title: "Other", column: "todo", parent: "T-1" },
    { type: "create", actor: "human", ticketType: "issue", title: "Fault", column: "todo", parent: "T-1" },
    { type: "take", ticket: "T-2", actor: "developer" },
  ).state;
  assert.equal(ticket(state, "T-5").type, "issue");
  assert.ok(ticket(state, "T-4").arrival < ticket(state, "T-5").arrival);
  assert.ok(ticket(state, "T-2").arrival < ticket(state, "T-5").arrival);
  assert.deepEqual(queueOf(board, state), [["take", "T-2"], ["take", "T-5"], ["take", "T-4"]]);
  assert.deepEqual(queueOf(board, oldest(state, "T-5")), [["take", "T-2"], ["take", "T-5"], ["take", "T-4"]]);
});

test("the queue serves every take before an idle trigger", () => {
  const board = devBoard({ pm: true });
  const state = run(board, emptyState(), story()).state;
  assert.deepEqual(queueOf(board, state), [["take", "T-1"], ["idle", null]]);
});

test("within a rank the queue serves the oldest arrival first", () => {
  const board = devBoard();
  const state = run(board, groomed(board), humanMerge("First"), humanMerge("Second")).state;
  assert.deepEqual(queueOf(board, state).slice(0, 2), [["take", "T-4"], ["take", "T-5"]]);
  assert.deepEqual(queueOf(board, oldest(state, "T-5")).slice(0, 2), [["take", "T-5"], ["take", "T-4"]]);
});

test("a task waiting for its review is reviewed before an older task in To do is taken", () => {
  const board = devBoard();
  const state = run(board, groomed(board),
    { type: "create", actor: "human", ticketType: "development", title: "Next", column: "todo", parent: "T-1" },
    { type: "take", ticket: "T-2", actor: "developer" }, { type: "branch", ticket: "T-2", branch: "kanban/dev/T-2" }, { type: "advance", ticket: "T-2", actor: "developer" },
  ).state;
  const review = state.tickets.find((item) => item.type === "review" && item.parent === "T-2");
  assert.ok(ticket(state, "T-4").arrival < review.arrival);
  assert.deepEqual(queueOf(board, state), [["take", review.id], ["take", "T-4"]]);
});

test("a merge ticket in Resolved is decided on before an older merge in To do is taken, which frees its branch first", () => {
  const board = devBoard();
  let state = run(board, resolvedTask(board), humanMerge("Waiting merge")).state;
  state = run(board, state, { type: "approve", ticket: "T-2", actor: "architect" }, { type: "merge-ticket", ticket: "T-2" }).state;
  const merge = state.tickets.find((item) => item.type === "merge" && item.parent === "T-2");
  state = run(board, state, { type: "take", ticket: merge.id, actor: "merger" }, { type: "advance", ticket: merge.id, actor: "merger" }).state;
  assert.equal(ticket(state, merge.id).column, "resolved");
  assert.ok(ticket(state, "T-5").arrival < ticket(state, merge.id).arrival);
  assert.deepEqual(queueOf(board, state).slice(0, 2), [["review", merge.id], ["take", "T-5"]]);
});

// Permissions alone.

test("decide answers the permission alone: null when allowed, a refusal otherwise", () => {
  const board = devBoard();
  const state = resolvedTask(board);
  assert.equal(decide(board, state, ticket(state, "T-2"), "architect", { type: "approve" }), null);
  assert.deepEqual(decide(board, state, ticket(state, "T-2"), "developer", { type: "approve" }), { refusal: "Only Architect, who created T-2, may approve it. Leave it to others and go on with your own ticket." });
  assert.equal(decide(board, state, null, "architect", { type: "create", ticketType: "qa", title: "x" }), null);
});

test("allowedActions lists what an actor may do on a ticket", () => {
  const board = devBoard();
  const state = run(board, groomed(board), { type: "take", ticket: "T-2", actor: "developer" }).state;
  assert.deepEqual(allowedActions(board, state, ticket(state, "T-2"), "developer"), ["advance", "reject", "note"]);
  assert.deepEqual(allowedActions(board, state, ticket(state, "T-2"), "architect"), ["cancel", "note"]);
  assert.deepEqual(allowedActions(board, state, ticket(state, "T-2"), "human"), ["advance", "reject", "return", "cancel", "note", "move"]);
  assert.deepEqual(returnTargets(board, state, ticket(state, "T-2"), "human"), ["todo"]);
  const rejected = rejectedTask(board);
  // In Feedback, a reject would send it where it is: not offered.
  assert.deepEqual(allowedActions(board, rejected, ticket(rejected, "T-2"), "architect"), ["return", "reopen", "cancel", "note"]);
  assert.deepEqual(returnTargets(board, rejected, ticket(rejected, "T-2"), "architect"), ["todo"]);
  assert.deepEqual(returnTargets(board, state, ticket(state, "T-2"), "developer"), []);
  assert.deepEqual(ACTIONS, ["create", "advance", "reject", "return", "approve", "reopen", "cancel", "note", "user-approve", "user-reject", "move"]);
  assert.deepEqual(SYSTEM_ACTIONS, ["take", "branch", "merge-done", "merge-ticket", "merge-held", "snapshot", "attempt", "call"]);
});

// A whole story, end to end.

test("a story goes from Backlog to Merged through every team, each step offered by the queue", () => {
  const board = devBoard({ settings: { humanInTheLoop: false } });
  let state = run(board, emptyState(), story()).state;
  const runs = [];
  const step = (expect, ...actions) => {
    const [item] = workFor(board, state, runs);
    assert.deepEqual([item.kind, item.ticket, item.actor], expect);
    if (item.kind === "take") state = run(board, state, { type: "take", ticket: item.ticket, actor: item.actor }).state;
    runs.push({ ticket: item.ticket, arrival: item.arrival, actor: item.actor, active: false });
    state = run(board, state, ...actions).state;
  };
  step(["take", "T-1", "viability"], { type: "advance", ticket: "T-1", actor: "viability" });
  step(["take", "T-1", "architect"],
    { type: "create", actor: "architect", working: "T-1", ticketType: "development", title: "Code" },
    { type: "create", actor: "architect", working: "T-1", ticketType: "qa", title: "Test", dependsOn: ["T-2"] },
    { type: "advance", ticket: "T-1", actor: "architect" });
  step(["take", "T-2", "developer"], { type: "branch", ticket: "T-2", branch: "t2" }, { type: "advance", ticket: "T-2", actor: "developer" });
  step(["take", "T-4", "reviewer"], { type: "advance", ticket: "T-4", actor: "reviewer" });
  step(["review", "T-2", "architect"], { type: "approve", ticket: "T-2", actor: "architect" }, { type: "merge-ticket", ticket: "T-2" });
  step(["take", "T-5", "merger"], { type: "advance", ticket: "T-5", actor: "merger" });
  step(["review", "T-5", "architect"], { type: "approve", ticket: "T-5", actor: "architect" });
  step(["take", "T-3", "qa"], { type: "advance", ticket: "T-3", actor: "qa" });
  step(["review", "T-3", "architect"], { type: "approve", ticket: "T-3", actor: "architect" });
  assert.equal(ticket(state, "T-2").column, "merged");
  assert.equal(ticket(state, "T-1").column, "resolved");
  assert.deepEqual(workFor(board, state, runs), []);
  state = run(board, state, { type: "approve", ticket: "T-1", actor: "human" }).state;
  assert.equal(ticket(state, "T-1").column, "done");
});

// Properties.

/** A small seeded generator, so a failing walk can be repeated. */
function random(seed) {
  let value = seed >>> 0;
  return () => ((value = (value * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}

/** Every action an actor might try on the board as it stands, allowed or not. */
function candidates(board, state, pick) {
  const list = [];
  const actors = board.actors.map((actor) => actor.id);
  const columns = board.columns.map((column) => column.id);
  for (const actor of actors) {
    list.push({ type: "create", actor, ticketType: pick(board.types), title: "t", working: pick([null, ...state.tickets.map((item) => item.id)]), dependsOn: state.tickets.length && pick([true, false]) ? [pick(state.tickets).id] : [] });
    for (const item of state.tickets) {
      for (const type of ACTIONS.filter((name) => name !== "create")) list.push({ type, actor, ticket: item.id, note: "n", column: pick(columns) });
    }
  }
  for (const item of workFor(board, state, [])) if (item.kind === "take") list.push({ type: "take", ticket: item.ticket, actor: item.actor });
  for (const item of state.tickets) {
    list.push({ type: "attempt", ticket: item.id, actor: item.assignee ?? "developer", arrival: item.arrival });
    list.push({ type: "branch", ticket: item.id, branch: `b-${item.id}` });
    list.push({ type: "merge-done", ticket: item.id });
    list.push({ type: "merge-ticket", ticket: item.id });
  }
  return list;
}

/** Actions that allowedActions says are allowed, which apply must allow too, plus the queue's takes. */
function likely(board, state, pick) {
  const list = [];
  for (const item of state.tickets) {
    for (const actor of board.actors) {
      for (const type of allowedActions(board, state, item, actor.id)) {
        const moves = board.columns.filter((other) => other.id !== item.column && other.id !== "in-progress");
        const column = type === "move" ? pick(moves).id : type === "return" ? pick(returnTargets(board, state, item, actor.id)) : undefined;
        list.push({ type, actor: actor.id, ticket: item.id, note: "n", column, listed: true });
      }
    }
  }
  for (const item of workFor(board, state, [])) if (item.kind === "take") list.push({ type: "take", ticket: item.ticket, actor: item.actor });
  return list;
}

function checkInvariants(board, state) {
  const columns = new Set(board.columns.map((column) => column.id));
  const ids = new Set();
  const human = board.actors.find((actor) => actor.kind === "human").id;
  for (const item of state.tickets) {
    assert.ok(!ids.has(item.id), `${item.id} appears twice`);
    ids.add(item.id);
    assert.ok(columns.has(item.column), `${item.id} is in a column the board does not have`);
    if (item.assignee !== null) assert.ok(canAct(board, item, item.assignee), `${item.id} in ${item.column} is assigned to ${item.assignee}, who cannot act on it`);
    if (CLOSED.includes(item.column)) assert.equal(item.assignee, null, `${item.id} is closed and assigned`);
    assert.equal(item.held === "user-review", item.column === "user-review", `${item.id} held ${item.held} in ${item.column}`);
    if (item.column === "user-review") assert.equal(item.assignee, human);
    assert.equal(wouldCycle(state, item.id, item.dependsOn), false, `${item.id} depends on a cycle`);
    // Nothing is left where nobody picks it up: Resolved and Feedback have someone to decide, and In progress has a
    // team at work or a ticket under it still to finish (a task with a branch is finished once merged).
    if (["resolved", "feedback"].includes(item.column)) assert.notEqual(item.assignee, null, `${item.id} is in ${item.column} and assigned to nobody`);
    if (item.column === "in-progress" && item.assignee === null) {
      const open = state.tickets.some((child) => child.parent === item.id && !(child.column === "merged" || child.column === "cancelled" || (child.column === "done" && (!child.branch || child.type === "merge"))));
      assert.ok(open, `${item.id} waits in In progress for nothing`);
    }
  }
  assert.equal(state.counters.ticket, state.tickets.length);
}

for (const [seed, hitl, retryLimit] of [[1, true, 1], [2, false, 1], [3, true, 1], [4, false, 1], [5, true, 1], [6, true, null], [7, false, null], [8, true, 0]]) {
  test(`no sequence of allowed actions leaves a ticket in a column the board lacks, twice, with an actor that cannot act on it, or where nobody picks it up (walk ${seed})`, () => {
    const board = devBoard({ pm: true, settings: { humanInTheLoop: hitl, retryLimit, reviewLimit: 2 } });
    const next = random(seed);
    const pick = (list) => list[Math.floor(next() * list.length)];
    let state = emptyState();
    let allowed = 0;
    for (let step = 0; step < 600; step++) {
      const pool = next() < 0.6 ? likely(board, state, pick) : [];
      const { listed = false, ...action } = { at: AT, ...pick(pool.length ? pool : candidates(board, state, pick)) };
      const result = apply(board, state, action);
      if (listed) assert.equal(result.refusal, undefined, `${action.type} by ${action.actor} on ${action.ticket} was listed as allowed and refused`);
      if (result.refusal !== undefined) {
        assert.equal(typeof result.refusal, "string");
        assert.ok(result.refusal.length > 10);
        continue;
      }
      allowed++;
      state = result.state;
      checkInvariants(board, state);
      for (const item of workFor(board, state, [])) assert.ok(item.kind === "idle" || state.tickets.some((ticketItem) => ticketItem.id === item.ticket));
    }
    assert.ok(allowed > 200, `only ${allowed} actions were allowed`);
  });
}

// The person's part, and a story passed up, as the integration of the boards settled them.

test("in User review the person approves or rejects, and may add a note; nothing else is offered there", () => {
  const board = devBoard({ pm: true });
  const state = run(board, emptyState(), story("pm"), { type: "move", ticket: "T-1", actor: "human", column: "resolved" }, { type: "approve", ticket: "T-1", actor: "pm" }).state;
  assert.equal(ticket(state, "T-1").column, "user-review");
  assert.deepEqual(allowedActions(board, state, ticket(state, "T-1"), "human"), ["note", "user-approve", "user-reject"]);
  assert.deepEqual(returnTargets(board, state, ticket(state, "T-1"), "human"), []);
  for (const action of [{ type: "move", column: "backlog" }, { type: "cancel" }, { type: "reject", note: "No." }, { type: "return", column: "backlog", note: "Again." }]) {
    assert.equal(refusal(board, state, { ...action, ticket: "T-1", actor: "human" }), `${REFUSALS.userReviewOnly(ticket(state, "T-1"))} You may instead add a note to it, approve it as the person, or reject it as the person.`);
  }
  run(board, state, { type: "note", ticket: "T-1", actor: "human", note: "Looks right." }, { type: "user-reject", ticket: "T-1", actor: "human", note: "Not yet." });
  // Elsewhere the person may still do anything.
  const resolved = run(board, emptyState(), story("pm"), { type: "move", ticket: "T-1", actor: "human", column: "resolved" }).state;
  assert.ok(["move", "cancel", "reject", "approve"].every((type) => allowedActions(board, resolved, ticket(resolved, "T-1"), "human").includes(type)));
});

test("with the human in the loop, a story the person approves goes to Done: the person is who decides", () => {
  const board = devBoard();
  const state = run(board, emptyState(), story(), { type: "branch", ticket: "T-1", branch: "kanban/dev/T-1" }, { type: "move", ticket: "T-1", actor: "human", column: "resolved" }).state;
  assert.equal(ticket(state, "T-1").assignee, "human");
  const { state: after, events } = run(board, state, { type: "approve", ticket: "T-1", actor: "human" });
  assert.equal(ticket(after, "T-1").column, "done");
  assert.equal(events.some((event) => event.type === "told"), false);
  assert.equal(events.find((event) => event.type === "merge").into, null);
});

test("a team that created a waiting story's tasks may reject the story to its creator with a note; its open tasks are cancelled with it", () => {
  const board = devBoard({ pm: true });
  let state = run(board, emptyState(),
    story("pm"),
    { type: "take", ticket: "T-1", actor: "viability" }, { type: "advance", ticket: "T-1", actor: "viability" },
    { type: "take", ticket: "T-1", actor: "architect" },
    { type: "create", actor: "architect", working: "T-1", ticketType: "development", title: "One" },
    { type: "create", actor: "architect", working: "T-1", ticketType: "development", title: "Two" },
    { type: "advance", ticket: "T-1", actor: "architect" },
    { type: "take", ticket: "T-2", actor: "developer" },
    { type: "reject", ticket: "T-2", actor: "developer", note: "The code is not as the task says." },
  ).state;
  assert.deepEqual([ticket(state, "T-1").column, ticket(state, "T-1").assignee], ["in-progress", null]);
  assert.equal(refusal(board, state, { type: "reject", ticket: "T-1", actor: "architect" }), REFUSALS.needsNote("reject"));
  assert.match(refusal(board, state, { type: "reject", ticket: "T-1", actor: "developer", note: "No." }), /^Only nobody|^Only the actor T-1 is assigned to may reject it/);
  const { state: after, events } = run(board, state, { type: "reject", ticket: "T-1", actor: "architect", note: "The story cannot be done as approved." });
  assert.deepEqual([ticket(after, "T-1").column, ticket(after, "T-1").assignee], ["feedback", "pm"]);
  assert.deepEqual([ticket(after, "T-2").column, ticket(after, "T-3").column], ["cancelled", "cancelled"]);
  assert.ok(events.some((event) => event.type === "note" && event.ticket === "T-1" && event.note.kind === "rejection"));
  // A story that does not wait for its tasks is not the architect's to reject.
  const backlog = run(board, emptyState(), story("pm")).state;
  assert.match(refusal(board, backlog, { type: "reject", ticket: "T-1", actor: "architect", note: "No." }), /may reject it/);
});

test("only the team that broke the story down passes it up: a developer that filed an issue under the story may not reject it", () => {
  const board = devBoard({ pm: true });
  const state = run(board, emptyState(),
    story("pm"),
    { type: "take", ticket: "T-1", actor: "viability" }, { type: "advance", ticket: "T-1", actor: "viability" },
    { type: "take", ticket: "T-1", actor: "architect" },
    { type: "create", actor: "architect", working: "T-1", ticketType: "development", title: "One" },
    { type: "advance", ticket: "T-1", actor: "architect" },
    { type: "take", ticket: "T-2", actor: "developer" },
    { type: "create", actor: "developer", working: "T-2", ticketType: "issue", title: "Found on the way" },
  ).state;
  assert.equal(ticket(state, "T-3").parent, "T-1");
  assert.equal(ticket(state, "T-3").creator, "developer");
  assert.match(refusal(board, state, { type: "reject", ticket: "T-1", actor: "developer", note: "No." }), /may reject it/);
  assert.ok(!allowedActions(board, state, ticket(state, "T-1"), "developer").includes("reject"));
  assert.ok(allowedActions(board, state, ticket(state, "T-1"), "architect").includes("reject"));
});

test("a story passed up cancels every open ticket under it, a review of a sibling task included", () => {
  const board = devBoard({ pm: true });
  const state = run(board, emptyState(),
    story("pm"),
    { type: "take", ticket: "T-1", actor: "viability" }, { type: "advance", ticket: "T-1", actor: "viability" },
    { type: "take", ticket: "T-1", actor: "architect" },
    { type: "create", actor: "architect", working: "T-1", ticketType: "development", title: "One" },
    { type: "create", actor: "architect", working: "T-1", ticketType: "development", title: "Two" },
    { type: "advance", ticket: "T-1", actor: "architect" },
    { type: "take", ticket: "T-2", actor: "developer" }, { type: "advance", ticket: "T-2", actor: "developer" },
  ).state;
  const review = state.tickets.find((item) => item.type === "review" && item.parent === "T-2");
  assert.equal(review.column, "todo");
  const after = run(board, state, { type: "reject", ticket: "T-1", actor: "architect", note: "The story cannot stand." }).state;
  const open = after.tickets.filter((item) => item.id !== "T-1" && !CLOSED.includes(item.column));
  assert.deepEqual(open, []);
  assert.equal(ticket(after, review.id).column, "cancelled");
});

test("a merge held by the person's uncommitted changes is said on the ticket as a system note, and nothing else changes", () => {
  const board = devBoard();
  const state = run(board, emptyState(), story(), { type: "branch", ticket: "T-1", branch: "kanban/dev/T-1" }, { type: "move", ticket: "T-1", actor: "human", column: "resolved" }, { type: "approve", ticket: "T-1", actor: "human" }).state;
  const { state: after, events } = run(board, state, { type: "merge-held", ticket: "T-1", note: "src/a.js has uncommitted changes the merge would touch." });
  assert.deepEqual(events.map((event) => [event.type, event.note?.kind, event.note?.actor]), [["note", "system", "system"]]);
  assert.equal(ticket(after, "T-1").column, "done");
  assert.equal(ticket(after, "T-1").attempts, 0);
  assert.equal(refusal(board, after, { type: "merge-held", ticket: "T-1" }), REFUSALS.malformed("merge-held"));
  assert.ok(SYSTEM_ACTIONS.includes("merge-held"));
  assert.equal(apply(board, after, { type: "merge-held", ticket: "T-1", note: "x", actor: "human", at: AT }).refusal, undefined, "the server's, whoever it names");
});

test("a ticket is not returned to the column it is in, nor rejected to Feedback while it is there", () => {
  const board = devBoard();
  const state = run(board, emptyState(), story()).state;
  assert.equal(refusal(board, state, { type: "return", ticket: "T-1", actor: "human", column: "backlog", note: "Again." }), REFUSALS.alreadyThere(ticket(state, "T-1"), "Backlog"));
  assert.ok(!returnTargets(board, state, ticket(state, "T-1"), "human").includes("backlog"));
  const feedback = run(board, state, { type: "move", ticket: "T-1", actor: "human", column: "feedback" }).state;
  assert.ok(!allowedActions(board, feedback, ticket(feedback, "T-1"), "human").includes("reject"));
});

// After the first live run: a cancelled dependency frees its dependents, a reopened ticket goes back to where its work
// is, refusals name actors as a reader knows them, and what each open ticket waits for.

/** The whole story resolved: T-2 merged, T-3 (QA) done, so T-1 is in Resolved for its creator, the person. */
function resolvedStory(board = devBoard()) {
  return run(board, resolvedTask(board),
    { type: "approve", ticket: "T-2", actor: "architect" },
    { type: "merge-done", ticket: "T-2" },
    { type: "take", ticket: "T-3", actor: "qa" },
    { type: "advance", ticket: "T-3", actor: "qa" },
    { type: "approve", ticket: "T-3", actor: "architect" },
  ).state;
}

test("a cancelled ticket frees the open tickets that waited for it, each with a system note and an event of its own", () => {
  const board = devBoard();
  const state = run(board, groomed(board), { type: "create", actor: "architect", parent: "T-1", ticketType: "design", title: "Look", dependsOn: ["T-2", "T-3"] }).state;
  const { state: after, events } = run(board, state, { type: "cancel", ticket: "T-3", actor: "architect" });
  assert.deepEqual(ticket(after, "T-4").dependsOn, ["T-2"]);
  assert.equal(isReady(after, "T-4"), false, "it still waits for T-2");
  assert.deepEqual(events.filter((event) => event.ticket === "T-4").map((event) => [event.type, event.note?.kind ?? event.from, event.note?.text ?? event.dependsOn]), [
    ["freed", "T-3", ["T-2"]],
    ["note", "system", "T-4 no longer waits for T-3, which was cancelled."],
  ]);
  assert.equal(events.find((event) => event.type === "note" && event.ticket === "T-4").note.actor, "system");
  const done = run(board, after, { type: "take", ticket: "T-2", actor: "developer" }, { type: "cancel", ticket: "T-2", actor: "architect" }).state;
  assert.deepEqual(ticket(done, "T-4").dependsOn, []);
  assert.equal(isReady(done, "T-4"), true);
  assert.deepEqual(workFor(board, done, []).map((item) => [item.ticket, item.actor]), [["T-4", "designer"]]);
});

test("a closed dependent keeps its dependencies when what it waited for is cancelled", () => {
  const board = devBoard();
  const { state, events } = run(board, groomed(board), { type: "cancel", ticket: "T-3", actor: "architect" }, { type: "cancel", ticket: "T-2", actor: "architect" });
  assert.deepEqual(ticket(state, "T-3").dependsOn, ["T-2"]);
  assert.ok(!events.some((event) => event.type === "freed"));
});

test("cancelling a ticket cancels the tickets under it, and frees the open tickets that waited for any of them", () => {
  const board = devBoard();
  const state = run(board, groomed(board), story("human", { title: "After search", dependsOn: ["T-2"] })).state;
  const { state: after, events } = run(board, state, { type: "cancel", ticket: "T-1", actor: "human", note: "Dropped." });
  assert.deepEqual(["T-1", "T-2", "T-3"].map((id) => ticket(after, id).column), ["cancelled", "cancelled", "cancelled"]);
  assert.deepEqual(ticket(after, "T-3").dependsOn, ["T-2"], "a ticket cancelled with it is not freed");
  assert.deepEqual(ticket(after, "T-4").dependsOn, []);
  assert.deepEqual(events.filter((event) => event.type === "freed").map((event) => [event.ticket, event.from]), [["T-4", "T-2"]]);
  assert.equal(refusal(board, after, story("human", { dependsOn: ["T-2"] })), REFUSALS.dependencyCancelled("T-5", "T-2"), "a new dependency on a cancelled ticket is still refused");
});

test("a story reopened from Resolved goes to Refinement, for the team that turns it into tasks; any other ticket to To do", () => {
  const board = devBoard();
  const state = resolvedStory(board);
  assert.equal(ticket(state, "T-1").column, "resolved");
  assert.equal(ticket(state, "T-1").assignee, "human");
  const { state: after, events } = run(board, state, { type: "reopen", ticket: "T-1", actor: "human", note: "The planets are drawn inside the star." });
  assert.equal(ticket(after, "T-1").column, "refinement");
  assert.equal(ticket(after, "T-1").assignee, null);
  assert.deepEqual(events.find((event) => event.type === "note").note, { at: AT, actor: "human", kind: "reopen", text: "The planets are drawn inside the star." });
  assert.deepEqual(workFor(board, after, []).map((item) => [item.ticket, item.actor]), [["T-1", "architect"]]);
  const task = run(board, resolvedTask(board), { type: "reopen", ticket: "T-2", actor: "architect", note: "Again." }).state;
  assert.equal(ticket(task, "T-2").column, "todo");
});

test("a ticket reopened from Feedback goes back to the column it was sent to Feedback from", () => {
  const board = devBoard();
  // The architect asks the person about the story while it designs it in Refinement.
  const asked = run(board, emptyState(), story(), { type: "take", ticket: "T-1", actor: "viability" }, { type: "advance", ticket: "T-1", actor: "viability" }, { type: "take", ticket: "T-1", actor: "architect" }, { type: "reject", ticket: "T-1", actor: "architect", note: "Which galaxy?" }).state;
  assert.equal(ticket(asked, "T-1").column, "feedback");
  assert.equal(ticket(asked, "T-1").feedbackFrom, "refinement");
  assert.equal(ticket(run(board, asked, { type: "reopen", ticket: "T-1", actor: "human", note: "Ours." }).state, "T-1").column, "refinement");
  // Viability turned it down in Backlog: it goes back there.
  const declined = run(board, emptyState(), story(), { type: "take", ticket: "T-1", actor: "viability" }, { type: "reject", ticket: "T-1", actor: "viability", note: "Exists elsewhere." }).state;
  assert.equal(ticket(run(board, declined, { type: "reopen", ticket: "T-1", actor: "human", note: "Ours differs." }).state, "T-1").column, "backlog");
  // A task its worker sent back from In progress goes to To do, where its team takes it.
  const task = run(board, groomed(board), { type: "take", ticket: "T-2", actor: "developer" }, { type: "reject", ticket: "T-2", actor: "developer", note: "Unclear." }).state;
  assert.equal(ticket(task, "T-2").feedbackFrom, "in-progress");
  assert.equal(ticket(run(board, task, { type: "reopen", ticket: "T-2", actor: "architect", note: "Clear now." }).state, "T-2").column, "todo");
  // A story the person sent back from User review goes to Refinement, as from Resolved.
  const pmBoard = devBoard({ pm: true });
  const held = run(pmBoard, emptyState(), story("pm"), { type: "move", ticket: "T-1", actor: "human", column: "resolved" }, { type: "approve", ticket: "T-1", actor: "pm" }, { type: "user-reject", ticket: "T-1", actor: "human", note: "Not yet." }).state;
  assert.equal(ticket(run(pmBoard, held, { type: "reopen", ticket: "T-1", actor: "pm", note: "Do the rest." }).state, "T-1").column, "refinement");
});

test("a story that left In progress for Feedback is reopened to Refinement, for the architect, not to Backlog", () => {
  const board = devBoard();
  // Every task under it cancelled: nothing is left to finish it, so it goes to Feedback for its creator, the person.
  const emptied = run(board, groomed(board), { type: "cancel", ticket: "T-2", actor: "architect" }, { type: "cancel", ticket: "T-3", actor: "architect" }).state;
  assert.equal(ticket(emptied, "T-1").column, "feedback");
  assert.equal(ticket(emptied, "T-1").feedbackFrom, "in-progress");
  const reopened = run(board, emptied, { type: "reopen", ticket: "T-1", actor: "human", note: "Make the tasks again, smaller." }).state;
  assert.equal(ticket(reopened, "T-1").column, "refinement");
  assert.deepEqual(workFor(board, reopened, []).map((item) => [item.ticket, item.actor]), [["T-1", "architect"]]);
});

test("a ticket reopened from Feedback goes back to a column of the board's own; a remembered column the board no longer has gives the earlier rule", () => {
  const value = defaultBoard();
  value.id = "dev";
  value.actors = value.actors.filter((actor) => actor.id !== "pm").map((actor) => (actor.kind === "team" ? { ...actor, workflowId: WORKFLOW(actor.id) } : actor));
  value.columns = [...value.columns, { id: "parked", name: "Parked", role: "none" }];
  const { board, problems } = normalizeBoard(value, KNOWN);
  assert.deepEqual(problems, []);
  const asked = run(board, emptyState(), story(), { type: "take", ticket: "T-1", actor: "viability" }, { type: "reject", ticket: "T-1", actor: "viability", note: "Which one?" }).state;
  ticket(asked, "T-1").feedbackFrom = "parked";
  assert.equal(ticket(run(board, asked, { type: "reopen", ticket: "T-1", actor: "human", note: "Park it." }).state, "T-1").column, "parked");
  ticket(asked, "T-1").feedbackFrom = "gone";
  assert.equal(ticket(run(board, asked, { type: "reopen", ticket: "T-1", actor: "human", note: "Again." }).state, "T-1").column, "backlog");
});

test("a ticket in Feedback that does not remember where it came from is reopened by the earlier rule", () => {
  const board = devBoard();
  const asked = run(board, emptyState(), story(), { type: "take", ticket: "T-1", actor: "viability" }, { type: "advance", ticket: "T-1", actor: "viability" }, { type: "take", ticket: "T-1", actor: "architect" }, { type: "reject", ticket: "T-1", actor: "architect", note: "Which galaxy?" }).state;
  delete ticket(asked, "T-1").feedbackFrom;
  assert.equal(ticket(run(board, asked, { type: "reopen", ticket: "T-1", actor: "human", note: "Ours." }).state, "T-1").column, "backlog");
});

test("the rules' refusals name a team by its name and the human as the person", () => {
  const board = devBoard();
  const taken = run(board, groomed(board), { type: "take", ticket: "T-2", actor: "developer" }).state;
  assert.equal(refusal(board, taken, { type: "advance", ticket: "T-2", actor: "architect" }), "Only Developer, to whom T-2 is assigned, may advance it. You may instead cancel it or add a note to it.");
  assert.equal(refusal(board, resolvedTask(board), { type: "approve", ticket: "T-2", actor: "developer" }), "Only Architect, who created T-2, may approve it. Leave it to others and go on with your own ticket.");
  assert.match(refusal(board, taken, { type: "cancel", ticket: "T-1", actor: "architect" }), /^Only the person, who created T-1, may cancel it\./);
  assert.match(refusal(board, taken, { type: "note", ticket: "T-2", actor: "qa", note: "x" }), /^Only its assignee \(Developer\) or its creator \(Architect\) may add a note to T-2\./);
  assert.equal(refusal(board, taken, { type: "take", ticket: "T-2", actor: "qa" }), "QA does not take development tickets in In progress.");
  assert.equal(refusal(board, groomed(board), { type: "take", ticket: "T-2", actor: "human" }), "The person does not take development tickets in To do.");
  const limited = devBoard({ settings: { retryLimit: 0 } });
  const once = run(limited, groomed(limited), { type: "take", ticket: "T-2", actor: "developer" }).state;
  const tried = run(limited, once, { type: "attempt", ticket: "T-2", actor: "developer", arrival: ticket(once, "T-2").arrival });
  assert.equal(tried.events.find((event) => event.type === "note").note.text, "Developer was called 1 times on T-2 and ended without a verdict each time. Read its calls, then reopen the ticket or cancel it.");
});

test("what each open ticket waits for, when no team can take it now", () => {
  const board = devBoard();
  const state = groomed(board);
  assert.deepEqual(waitsOf(board, state), [
    { ticket: "T-1", text: "T-1 waits for the tickets under it: T-2 and T-3." },
    { ticket: "T-3", text: "T-3 waits for T-2." },
  ]);
  const design = run(board, state, { type: "create", actor: "architect", parent: "T-1", ticketType: "design", title: "Look", dependsOn: ["T-2", "T-3"] }).state;
  assert.equal(waitsOf(board, design).find((entry) => entry.ticket === "T-4").text, "T-4 waits for T-2 and T-3.");
  assert.equal(waitsOf(board, resolvedStory(board)).find((entry) => entry.ticket === "T-1").text, "T-1 waits for the person in Resolved.");
  const lonely = devBoard({ without: ["viability"] });
  assert.deepEqual(waitsOf(lonely, run(lonely, emptyState(), story()).state), [{ ticket: "T-1", text: "T-1 waits in Backlog: no team takes story tickets there." }]);
  const working = run(board, state, { type: "take", ticket: "T-2", actor: "developer" }).state;
  assert.ok(!waitsOf(board, working).some((entry) => entry.ticket === "T-2"), "a ticket a team works on waits for nothing");
  assert.deepEqual(waitsOf(board, emptyState()), []);
});

test("a ticket tried too often waits for a decision, and a long list of ids is cut after eight", () => {
  // Tried once under a limit of two; the person then lowers the limit to none, so it is past its limit in To do.
  const patient = devBoard({ settings: { retryLimit: 2 } });
  const once = run(patient, groomed(patient), { type: "take", ticket: "T-2", actor: "developer" }).state;
  const tried = run(patient, once, { type: "attempt", ticket: "T-2", actor: "developer", arrival: ticket(once, "T-2").arrival }).state;
  assert.equal(ticket(tried, "T-2").column, "todo");
  const limited = devBoard({ settings: { retryLimit: 0 } });
  assert.deepEqual(workFor(limited, tried, []).filter((item) => item.ticket === "T-2"), []);
  assert.equal(waitsOf(limited, tried).find((entry) => entry.ticket === "T-2")?.text, "T-2 was tried 1 times without a verdict. Reopen it or cancel it.");
  const board = devBoard();
  let state = groomed(board);
  for (let index = 0; index < 8; index += 1) state = run(board, state, { type: "create", actor: "architect", parent: "T-1", ticketType: "docs", title: `Page ${index}` }).state;
  assert.equal(waitsOf(board, state).find((entry) => entry.ticket === "T-1").text, "T-1 waits for the tickets under it: T-2, T-3, T-4, T-5, T-6, T-7, T-8, T-9, and 2 more.");
});
