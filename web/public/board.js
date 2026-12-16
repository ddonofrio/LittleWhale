// A Kanban board's rules, shared by the server and the browser: a board's definition checked, and every change to a
// board's tickets decided by one function, `apply`, that takes the state and an action and answers the new state
// and its events, or a refusal: a sentence that says why and what the actor may do instead, since a small model
// reads it. The queue is derived from the tickets by `workFor`, never stored, so a restart gives the same answer.
// It holds no IO: the time (`at`) and whatever happened outside (a branch made, a merge done, a run that ended)
// come in through actions, and ticket ids come from a counter in the state. It does not store, run, or draw
// anything; the server keeps the state and the ticket's text, and writes the events.
//
// A column's role is what the machinery knows it as, and a role's column has the role as its id, so a ticket's
// column says its role. Tickets record actors (the human, or a team, which is a workflow), never agents.

export const LIMITS = { name: 80, id: 40, title: 200, description: 20000, note: 8000, columns: 32, actors: 32, types: 32, takes: 32, dependsOn: 32, reviewLimit: 100, retryLimit: 10, concurrency: 8, folder: 1024, setup: 2000, branch: 200 };
/** The roles the machinery knows a column as, in the order of the default board. One column per role. */
export const ROLES = ["backlog", "refinement", "todo", "in-progress", "resolved", "user-review", "done", "merged", "feedback", "cancelled"];
/** The role of a column the machinery knows nothing about. */
export const NO_ROLE = "none";
/** The ticket types the machinery knows. A board may add names of its own. */
export const TYPES = ["story", "development", "issue", "review", "qa", "design", "security", "docs", "merge"];
/**
 * What a ticket of each type does to the work, the one place where the rules name types: it `checks` work that is
 * built, `fixes` it, `closes` its story (the documentation, the last of it), or `builds` it, as any type a board adds
 * does; `story` and `merge` are the machinery's own. The queue reads it (`workFor`), and readiness (`isReady`).
 */
export const WORK_OF = { story: "story", development: "builds", issue: "fixes", review: "checks", qa: "checks", design: "checks", security: "checks", docs: "closes", merge: "merge" };
/** What a ticket does to the work, by its type (`WORK_OF`). */
export const workOf = (type) => WORK_OF[type] ?? "builds";
/** The roles of the columns where a ticket is closed. */
export const CLOSED = ["done", "merged", "cancelled"];
/**
 * The kinds a ticket's note may have; `system` is the board's own, `question` the note of an ask, `reopen` the note a
 * ticket is reopened with, `return` the note it is returned with, so that every way back leaves a note told apart.
 */
export const NOTE_KINDS = ["note", "approval", "drift", "question", "answer", "reopen", "return", "system"];
/** The kinds of note an actor writes with the `note` action. */
const WRITTEN_KINDS = ["note", "drift", "question", "answer"];
/** The actions of actors: the architecture's table, and `move`, the human's drag of a card. */
export const ACTIONS = ["create", "advance", "ask", "return", "approve", "reopen", "cancel", "note", "user-approve", "user-reject", "move"];
/** The server's own actions: what follows by itself where the server must act. Never offered to agents. */
export const SYSTEM_ACTIONS = ["take", "branch", "merge-done", "merge-ticket", "merge-held", "snapshot", "attempt", "call"];
/** The ticket types that get a peer review when they advance. */
const REVIEWED = ["development", "issue"];

export const COLUMN_NAMES = { backlog: "Backlog", refinement: "Refinement", todo: "To do", "in-progress": "In progress", resolved: "Resolved", "user-review": "User review", done: "Done", merged: "Merged", feedback: "Feedback", cancelled: "Cancelled" };
/** `retryLimit` null: a run that ended without a verdict is tried again without limit, the user's decision. */
export const DEFAULT_SETTINGS = { humanInTheLoop: true, reviewLimit: 5, retryLimit: null, concurrency: 2 };
/** The roles of the columns a team creates tickets in, takes them from, and returns them to: where a ticket starts. */
export const START_ROLES = ["backlog", "refinement", "todo"];
/** Where no trigger sends a ticket: it gets there only through the board's own steps. */
const NOT_THEN = ["merged", "user-review", "cancelled"];
/** Whether a count is past a limit; a null limit is no limit. */
export const pastLimit = (count, limit) => limit !== null && limit !== undefined && count > limit;
export const DEFAULT_COLUMNS = ROLES.map((role) => ({ id: role, name: COLUMN_NAMES[role], role }));

const task = (type) => ({ column: "todo", type, then: "resolved" });
const team = (id, name, fields) => ({ id, name, kind: "team", workflowId: null, creates: [], returnsTo: null, takes: [], whenIdle: false, ...fields });
/**
 * The actors of a development board. Teams come without a workflow: the predefined boards name them. The development
 * board leaves out `pm`, whose part the human plays; Self-Improvement's keeps it. A team that takes tickets from the
 * column it would return them to has nowhere to return them (it would get them back), so it asks their creator
 * instead: only the architect returns, a story to Backlog for viability to look at again.
 */
export const DEFAULT_ACTORS = [
  { id: "human", name: "You", kind: "human", workflowId: null, creates: ["backlog"], returnsTo: "backlog", takes: [], whenIdle: false },
  team("viability", "Viability", { takes: [{ column: "backlog", type: "story", then: "refinement" }] }),
  team("architect", "Architect", { creates: ["todo"], returnsTo: "backlog", takes: [{ column: "refinement", type: "story", then: "in-progress" }] }),
  team("developer", "Developer", { creates: ["todo"], takes: [task("development"), task("issue")] }),
  team("reviewer", "Peer reviewer", { takes: [{ column: "todo", type: "review", then: "done" }] }),
  team("qa", "QA", { creates: ["todo"], takes: [task("qa")] }),
  team("designer", "Designer", { creates: ["todo"], takes: [task("design")] }),
  team("security", "Security", { creates: ["todo"], takes: [task("security")] }),
  team("writer", "Technical writer", { creates: ["todo"], takes: [task("docs")] }),
  team("merger", "Merger", { creates: ["todo"], takes: [task("merge")] }),
  team("pm", "Product manager", { creates: ["backlog"], returnsTo: "backlog", whenIdle: true }),
];

/** A new development board's definition, a fresh copy each time: the default columns, types, actors, and settings. */
export function defaultBoard() {
  return structuredClone({ id: null, name: "Software development", columns: DEFAULT_COLUMNS, types: TYPES, actors: DEFAULT_ACTORS, settings: DEFAULT_SETTINGS, source: { folder: "", setup: "" } });
}

/** A new board's state: no tickets, and its counters at zero. `idle` counts a whenIdle actor's runs that created nothing. */
export function emptyState() {
  return { tickets: [], counters: { ticket: 0, arrival: 0 }, idle: {} };
}

// Texts a model or a person reads. Each refusal says why, and what the actor may do instead.

const list = (items, last = "or") => (items.length < 3 ? items.join(` ${last} `) : `${items.slice(0, -1).join(", ")}, ${last} ${items.at(-1)}`);
const PHRASES = { advance: "advance it", ask: "ask its creator", return: "return it", approve: "approve it", reopen: "reopen it", cancel: "cancel it", note: "add a note to it", "user-approve": "approve it as the person", "user-reject": "send it back as the person", move: "move it" };
const PAST = { approve: "approved", reopen: "reopened", "user-approve": "approved as the person", "user-reject": "sent back as the person" };
const NOTE_VERBS = { ask: "ask", "user-reject": "ask", return: "return", reopen: "reopen" };
/** The second sentence of a refusal that leaves a team no way to send a ticket back but to its creator. */
const ASK_INSTEAD = "Ask its creator instead, with your questions and your opinion.";

export const REFUSALS = {
  malformed: (type) => `The ${type} action is missing a field, or has one of the wrong kind.`,
  unknownAction: (type) => `"${type}" is not an action of the board. The actions are: ${ACTIONS.filter((name) => name !== "move").join(", ")}.`,
  noActor: (id) => `There is no actor "${id}" on this board.`,
  noTicket: (id) => `There is no ticket ${id} on this board. Read the board to find the ticket you mean.`,
  noColumn: (id) => `The board has no column "${id}".`,
  unknownType: (type, types) => `"${type}" is not a ticket type of this board. The types are: ${types.join(", ")}.`,
  needsTitle: () => `A ticket needs a title of 1 to ${LIMITS.title} characters.`,
  cannotCreateHere: (column, columns) => (columns.length ? `You may not create tickets in ${column}. You may create them in: ${columns.join(", ")}.` : "You may not create tickets."),
  stale: (ticket, seen) => `${ticket.id} changed since you read it (revision ${ticket.revision}, you saw ${seen}). Read it again and decide on what it is now.`,
  closed: (ticket, column) => `${ticket.id} is in ${column}: it is closed, and only a note may be added to it.`,
  notAssignee: (ticket, type, assignee) => (ticket.assignee ? `Only ${assignee}, to whom ${ticket.id} is assigned, may ${PHRASES[type]}.` : `Only the actor ${ticket.id} is assigned to may ${PHRASES[type]}, and it is assigned to nobody.`),
  notCreator: (ticket, type, creator) => `Only ${creator}, who created ${ticket.id}, may ${type} it.`,
  notInvolved: (ticket, assignee, creator) => `Only its assignee (${assignee}) or its creator (${creator}) may add a note to ${ticket.id}.`,
  humanOnly: (what) => `Only the person may ${what}.`,
  wrongColumn: (ticket, column, type, columns) => `${ticket.id} is in ${column}; it can be ${PAST[type]} only from ${list(columns)}.`,
  needsNote: (type) => (type === "note" ? "A note needs text. Call again with the note." : type === "ask" ? "To send a ticket to its creator, write your questions and your opinion in the note. Call again with the note." : `To ${type} a ticket, write a note that says why. Call again with the note.`),
  noteKind: (kind) => `A note's kind is note, drift, question, or answer, not "${kind}".`,
  noNext: (ticket) => `${ticket.id} cannot be advanced from where it is: nothing on this board takes a ${ticket.type} ticket there. Move it by hand instead.`,
  noReturn: () => `You have no column to send a ticket back to. ${ASK_INSTEAD}`,
  returnTooFar: (ticket, column, limit) => `You may send ${ticket.id} back no further left than ${limit}, not to ${column}.`,
  returnForward: (ticket, column) => `A return sends ${ticket.id} back, not on to ${column}. To finish it, advance it.`,
  returnNowhere: (ticket, column) => `No team takes ${ticket.type} tickets in ${column}, so ${ticket.id} would wait there for ever. ${ASK_INSTEAD}`,
  returnToSelf: (ticket, column) => `You take ${ticket.type} tickets in ${column} yourself, so returning ${ticket.id} there would give it back to you. ${ASK_INSTEAD}`,
  noChildren: (ticket) => `${ticket.id} has no tickets under it, so nothing would finish it in In progress. Create its tasks first, then advance it.`,
  createClosed: (column) => `A ticket cannot be created in ${column}: a ticket starts open, and gets there through the board's steps. Create it in Backlog or To do.`,
  moveInProgress: (ticket) => `A ticket enters In progress when a team takes it, so ${ticket.id} cannot be moved there by hand. Move it to the column a team takes it from instead.`,
  alreadyThere: (ticket, column) => `${ticket.id} is already in ${column}.`,
  noTrigger: (ticket, actor, column) => `${capital(actor)} does not take ${ticket.type} tickets in ${column}.`,
  takenByOther: (ticket, assignee) => `${ticket.id} is assigned to ${assignee}.`,
  notReady: (ticket, waits) => `${ticket.id} is not ready: it waits for ${waits.join(", ")}.`,
  /** A creator that would approve a ticket that waits for the issues filed on it: it comes back when they are in. */
  waitsToApprove: (ticket, ids) => `${ticket.id} waits for ${list(ids, "and")}: it comes back to you, where you left it, once ${ids.length === 1 ? "it is" : "they are"} in its branch. Give no verdict now; end your turn with one line.`,
  triedTooOften: (ticket) => `${ticket.id} was tried ${ticket.attempts} times without a verdict.`,
  notDone: (ticket) => `${ticket.id} is not in Done, so it cannot be merged.`,
  mergeOpen: (ticket, merge) => `${ticket.id} already has an open merge ticket, ${merge}.`,
  dependencySelf: () => "A ticket cannot depend on itself. Remove it from the dependencies.",
  dependencyDuplicate: (dependency) => `${dependency} is listed twice in the dependencies. List each ticket once.`,
  dependencyMissing: (_id, dependency) => `There is no ticket ${dependency} on this board, so it cannot be a dependency. Name only tickets that exist, or none.`,
  issueOnWorking: (working) => `${working} is the ticket you work on: it will wait for the issue you file, so the issue cannot depend on it. Leave ${working} out of dependsOn; the issue is linked to it already.`,
  dependencyCancelled: (id, dependency) => `${dependency} is cancelled, so ${id} could never be ready. Depend on a ticket that is still open, or on none.`,
  dependencyAncestor: (id, dependency) => `${dependency} is an ancestor of ${id}, and a ticket may not depend on its own ancestor. Depend on the tickets beside it instead.`,
  dependencyCycle: (id, dependency) => `Depending on ${dependency} would make a cycle: ${dependency} already waits, directly or not, for ${id}. Remove that dependency.`,
  tooMany: (what, limit) => `A ticket has at most ${limit} ${what}.`,
  userReviewOnly: (ticket) => `${ticket.id} waits for the person in User review: there the person approves it or sends it back, and may add a note.`,
};
/** A sentence's first letter in capitals: an actor's name may start one ("the person"). */
const capital = (words) => `${words.charAt(0).toUpperCase()}${words.slice(1)}`;
const instead = (allowed) => (allowed.length ? `You may instead ${list(allowed.map((type) => PHRASES[type]))}.` : "Leave it to others and go on with your own ticket.");

/** The system note on a ticket that waited for tickets under it that were all cancelled. */
const allCancelledNote = (ticket) => `Every ticket under ${ticket.id} was cancelled, so nothing is left to finish it. Reopen it or cancel it.`;
/** The system note on an open ticket that waited for a ticket that was cancelled. */
const freedNote = (ticket, cancelled) => `${ticket.id} no longer waits for ${cancelled}, which was cancelled.`;
/** What the creator of a ticket held in User review is told. */
const toldDone = (ticket) => `${ticket.id} is done for you: the person decides on it now.`;
/**
 * The system note on a ticket advanced, or left by a call without a verdict, while tickets it depends on are not in the
 * branch yet (the issues its team filed): it went back to `column` to wait, and comes back to `team` when they are. The note carries `waits`, the ids.
 */
export const WAIT_NOTE = (ticket, ids, column, team) => `${ticket.id} waits for ${list(ids, "and")}, not in the branch yet: it went back to ${column}, and comes back to ${team} when ${ids.length === 1 ? "it is" : "they are"}.`;
/** The system note on a ticket whose runs kept ending without a verdict: it stays where it is, offered to nobody. */
const triedNote = (ticket, actor, times) => `${capital(actor)} was called ${times} times on ${ticket.id} and ended without a verdict each time, so it is not offered again until the person moves it or cancels it.`;

// Small readers.

/** A column id's role: a role's column has the role as its id. */
export const roleOf = (column) => (ROLES.includes(column) ? column : NO_ROLE);
const ticketOf = (state, id) => state.tickets.find((ticket) => ticket.id === id) ?? null;
const actorOf = (board, id) => board.actors.find((actor) => actor.id === id) ?? null;
const humanOf = (board) => board.actors.find((actor) => actor.kind === "human");
/**
 * An actor as the rules' texts name it, read by models and by the person alike: a team by its name, the human as
 * "the person" (whatever name the interface shows for it, so that no team takes itself for them), "nobody" for none.
 */
export const PERSON = "the person";
export function actorWords(board, id) {
  if (!id) return "nobody";
  const actor = actorOf(board, id);
  return actor?.kind === "human" ? PERSON : (actor?.name ?? id);
}
const columnName = (board, id) => board.columns.find((column) => column.id === id)?.name ?? id;
const columnIndex = (board, id) => board.columns.findIndex((column) => column.id === id);
const isClosed = (ticket) => CLOSED.includes(roleOf(ticket.column));
const childrenOf = (state, id) => state.tickets.filter((ticket) => ticket.parent === id);
/**
 * Whether a ticket's work is in the branch it goes to: merged, or done with nothing to merge (no branch, or a merge
 * ticket itself). A ticket done with a branch is not in it until its work is merged.
 */
const inBranch = (ticket) => {
  const role = roleOf(ticket.column);
  return role === "merged" || (role === "done" && (!ticket.branch || ticket.type === "merge"));
};
/** Whether a ticket under another is finished for it: in the branch (`inBranch`), or cancelled. */
const finished = (ticket) => inBranch(ticket) || roleOf(ticket.column) === "cancelled";
const asTicket = (state, ticket) => (typeof ticket === "string" ? ticketOf(state, ticket) : ticket);
const asActor = (board, actor) => (typeof actor === "string" ? actorOf(board, actor) : actor);
const text = (value, limit) => (typeof value === "string" && value.trim() && value.length <= limit ? value.trim() : null);

/**
 * The trigger of `actor` that names `ticket`: one of its `takes` for the ticket's column and type, or, for a ticket
 * it took from To do and that is now In progress, the trigger it took it by. Null when there is none.
 */
function triggerOf(actor, ticket) {
  if (!actor || actor.kind !== "team") return null;
  const role = roleOf(ticket.column);
  return actor.takes.find((take) => take.type === ticket.type && (take.column === role || (role === "in-progress" && take.column === "todo" && ticket.assignee === actor.id))) ?? null;
}

/** The first team whose trigger names the ticket as it stands, with that trigger, or null. */
function takerOf(board, ticket) {
  for (const actor of board.actors) {
    if (ticket.assignee && ticket.assignee !== actor.id) continue;
    const take = triggerOf(actor, ticket);
    if (take) return { actor, take };
  }
  return null;
}

/**
 * Whether an actor can act on a ticket as it stands: the human always; a team when a trigger of its own names the
 * ticket, or when it created a ticket that is in Resolved or Feedback.
 */
export function canAct(board, ticket, actorId) {
  const actor = actorOf(board, actorId);
  if (!actor) return false;
  if (actor.kind === "human") return true;
  if (["resolved", "feedback"].includes(roleOf(ticket.column)) && ticket.creator === actor.id) return true;
  return Boolean(triggerOf(actor, ticket));
}

// Dependencies. The missing, duplicate, and cycle checks are ported from DeepSeek Harness (MIT),
// packages/team/agent-team/src/task-graph.ts (`assertTaskGraphCandidate`), to plain JavaScript, with the board's
// two rules added: a cancelled dependency can never be met, and a ticket may not depend on its own ancestor.

/** The ids of a ticket's ancestors, nearest first, from `parent`. */
function ancestorsOf(state, parent) {
  const found = [];
  for (let id = parent; id && !found.includes(id); id = ticketOf(state, id)?.parent ?? null) found.push(id);
  return found;
}

/** The first dependency cycle of the graph where ticket `id` depends on `dependsOn`, as the id it reaches again, or null. */
function cycleIn(state, id, dependsOn) {
  const edges = new Map(state.tickets.map((ticket) => [ticket.id, ticket.dependsOn]));
  edges.set(id, dependsOn);
  const visiting = new Set();
  const visited = new Set();
  const visit = (node) => {
    if (visiting.has(node)) return node;
    if (visited.has(node) || !edges.has(node)) return null;
    visiting.add(node);
    for (const next of edges.get(node)) {
      const found = visit(next);
      if (found) return found;
    }
    visiting.delete(node);
    visited.add(node);
    return null;
  };
  for (const node of edges.keys()) {
    const found = visit(node);
    if (found) return found;
  }
  return null;
}

/**
 * Why ticket `id`, with parent `parent`, may not depend on `dependsOn`, as a refusal, or null. `creating`: `id` is
 * the id a new ticket would get, so it names no ticket yet, and a dependency on it is one on a ticket that does not exist.
 */
function dependencyProblem(state, id, dependsOn, parent, creating = false) {
  if (dependsOn.length > LIMITS.dependsOn) return REFUSALS.tooMany("dependencies", LIMITS.dependsOn);
  const seen = new Set();
  const ancestors = ancestorsOf(state, parent);
  for (const dependency of dependsOn) {
    if (dependency === id) return creating ? REFUSALS.dependencyMissing(id, dependency) : REFUSALS.dependencySelf();
    if (seen.has(dependency)) return REFUSALS.dependencyDuplicate(dependency);
    seen.add(dependency);
    const target = ticketOf(state, dependency);
    if (!target) return REFUSALS.dependencyMissing(id, dependency);
    if (roleOf(target.column) === "cancelled") return REFUSALS.dependencyCancelled(id, dependency);
    if (ancestors.includes(dependency)) return REFUSALS.dependencyAncestor(id, dependency);
  }
  const cycle = cycleIn(state, id, dependsOn);
  if (!cycle) return null;
  return REFUSALS.dependencyCycle(id, dependsOn.find((dependency) => cycleIn(state, id, [dependency]) !== null) ?? cycle);
}

/** Whether giving ticket `ticket` (an id or a ticket) the dependencies `dependsOn` would make a cycle, itself included. */
export function wouldCycle(state, ticket, dependsOn) {
  const id = typeof ticket === "string" ? ticket : ticket.id;
  return dependsOn.includes(id) || cycleIn(state, id, dependsOn) !== null;
}

/** The ids of the tickets a ticket depends on whose work is not in the branch (`inBranch`): missing ones included. */
const unmetOf = (state, ticket) => ticket.dependsOn.filter((id) => {
  const dependency = ticketOf(state, id);
  return !dependency || !inBranch(dependency);
});

/** Every ticket under a ticket, at any depth. */
function descendantsOf(state, id) {
  const found = [];
  for (let ids = [id]; ids.length;) {
    const next = state.tickets.filter((ticket) => ids.includes(ticket.parent) && !found.includes(ticket));
    found.push(...next);
    ids = next.map((ticket) => ticket.id);
  }
  return found;
}

/**
 * The ids of the tickets a ticket that closes its story (`WORK_OF`, documentation) waits for: every other ticket under
 * its parent, at any depth, that is not finished, leaving out other tickets that close, tickets that depend on it
 * (directly or not), and tickets under it, since those wait for it. None for any other ticket, or one without a parent.
 */
function storyWaitsOf(state, ticket) {
  if (workOf(ticket.type) !== "closes" || !ticket.parent || !ticket.id) return [];
  const waitsForIt = new Set([ticket.id, ...descendantsOf(state, ticket.id).map((item) => item.id)]);
  for (let grew = true; grew;) {
    grew = false;
    for (const item of state.tickets) {
      if (waitsForIt.has(item.id) || !item.dependsOn.some((id) => waitsForIt.has(id))) continue;
      waitsForIt.add(item.id);
      grew = true;
    }
  }
  return descendantsOf(state, ticket.parent)
    .filter((item) => !waitsForIt.has(item.id) && workOf(item.type) !== "closes" && !finished(item))
    .sort((a, b) => numberOf(a.id) - numberOf(b.id))
    .map((item) => item.id);
}

/**
 * Whether a ticket (an id or a ticket) is ready: every ticket it depends on exists and its work is in the branch
 * (`inBranch`), so that a work folder cut for it has that work, and, for a ticket that closes its story, the rest of
 * its story is finished (`storyWaitsOf`). A cancelled dependency is never met. Given `{ dependsOn }` alone, only the
 * dependencies are looked at.
 */
export function isReady(state, ticket) {
  const found = asTicket(state, ticket);
  if (!found) return false;
  return !unmetOf(state, found).length && !storyWaitsOf(state, found).length;
}

/** The ancestor of a ticket that is in Feedback, the nearest, or null: nothing is built under a question. */
const questionAbove = (state, ticket) => ancestorsOf(state, ticket.parent).map((id) => ticketOf(state, id)).find((item) => item && roleOf(item.column) === "feedback") ?? null;

/** The ids of the tickets that depend on a ticket (an id or a ticket). */
export function dependents(state, ticket) {
  const id = typeof ticket === "string" ? ticket : ticket.id;
  return state.tickets.filter((item) => item.dependsOn.includes(id)).map((item) => item.id);
}

// The definition.

const ID = /^[a-z0-9-]{1,40}$/;
const TYPE = /^[a-z][a-z0-9-]{0,39}$/;
const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const rolesText = ROLES.join(", ");

/**
 * A board's definition checked and cleaned: `{ board, problems }`, where `board` is null when there is a problem
 * and `problems` are sentences a person can act on. A board has one column per role (`ROLES`), whose id is the role,
 * and may have more columns with role `none`; its types are the machinery's (`TYPES`) and any it adds; it has one
 * human and teams, each running a workflow (checked against `known.workflowIds`, a Set, when given), creating in
 * columns, returning to one, and taking tickets of a type in a column, one actor per column and type.
 */
export function normalizeBoard(value, known = {}) {
  if (!isObject(value)) return { board: null, problems: ["A board must be an object."] };
  const { id = null, name = "", columns, types = TYPES, actors, settings = {}, source = {} } = value;
  const shape = [];
  if (!Array.isArray(columns)) shape.push("A board's columns must be a list.");
  if (!Array.isArray(types)) shape.push("A board's types must be a list.");
  if (!Array.isArray(actors)) shape.push("A board's actors must be a list.");
  if (!isObject(settings)) shape.push("A board's settings must be an object.");
  if (!isObject(source)) shape.push("A board's source must be an object.");
  if (shape.length) return { board: null, problems: shape };
  const problems = [];
  if (id !== null && (typeof id !== "string" || !/^[\w-]{1,80}$/.test(id))) problems.push("A board's id is 1 to 80 letters, digits, dashes, or underscores.");
  if (typeof name !== "string" || name.length > LIMITS.name) problems.push(`A board's name has at most ${LIMITS.name} characters.`);

  // Columns.
  if (columns.length > LIMITS.columns) problems.push(`A board has at most ${LIMITS.columns} columns.`);
  const kept = [];
  const byRole = new Map();
  for (const [index, column] of columns.entries()) {
    if (!isObject(column)) { problems.push(`Column ${index + 1} must be an object.`); continue; }
    const role = column.role ?? NO_ROLE;
    const given = typeof column.id === "string" ? column.id : "";
    if (role !== NO_ROLE && !ROLES.includes(role)) { problems.push(`Column "${given}" has the role "${role}", which the board does not know. Use one of: ${rolesText}, or none.`); continue; }
    if (role === NO_ROLE && (!ID.test(given) || ROLES.includes(given))) { problems.push(`Column ${index + 1} needs an id of 1 to ${LIMITS.id} lowercase letters, digits, or dashes that is not a role's name.`); continue; }
    const label = column.name ?? (COLUMN_NAMES[role] ?? given);
    if (typeof label !== "string" || label.length > LIMITS.name) { problems.push(`Column "${given}" has a name of at most ${LIMITS.name} characters.`); continue; }
    if (role !== NO_ROLE) {
      if (byRole.has(role)) { problems.push(`The role "${role}" is given to two columns, "${byRole.get(role)}" and "${given}". Give each role one column.`); continue; }
      byRole.set(role, given);
    }
    const columnId = role === NO_ROLE ? given : role;
    if (kept.some((other) => other.id === columnId)) { problems.push(`Two columns have the id "${columnId}". Give each its own.`); continue; }
    kept.push({ id: columnId, name: label.trim() || (COLUMN_NAMES[role] ?? columnId), role });
  }
  for (const role of ROLES) if (!byRole.has(role)) problems.push(`No column has the role "${role}". Add a column with that role.`);

  // Types.
  const keptTypes = [...TYPES];
  for (const type of types) {
    if (typeof type !== "string" || !TYPE.test(type)) { problems.push(`A ticket type is 1 to ${LIMITS.id} lowercase letters, digits, or dashes, starting with a letter.`); continue; }
    if (!keptTypes.includes(type)) keptTypes.push(type);
  }
  if (keptTypes.length > LIMITS.types) problems.push(`A board has at most ${LIMITS.types} ticket types.`);

  // Actors.
  if (actors.length > LIMITS.actors) problems.push(`A board has at most ${LIMITS.actors} actors.`);
  const keptActors = [];
  const takers = new Map();
  for (const [index, actor] of actors.entries()) {
    if (!isObject(actor)) { problems.push(`Actor ${index + 1} must be an object.`); continue; }
    const { id: actorId, kind, workflowId = null, creates = [], returnsTo = null, takes = [], whenIdle = false } = actor;
    if (typeof actorId !== "string" || !ID.test(actorId)) { problems.push(`Actor ${index + 1} needs an id of 1 to ${LIMITS.id} lowercase letters, digits, or dashes.`); continue; }
    if (keptActors.some((other) => other.id === actorId)) { problems.push(`Two actors have the id "${actorId}". Give each its own.`); continue; }
    if (kind !== "human" && kind !== "team") { problems.push(`The actor "${actorId}" is a human or a team.`); continue; }
    const label = actor.name ?? actorId;
    if (typeof label !== "string" || label.length > LIMITS.name) problems.push(`The actor "${actorId}" has a name of at most ${LIMITS.name} characters.`);
    if (kind === "team") {
      if (typeof workflowId !== "string" || !workflowId) problems.push(`The team "${actorId}" has no workflow. Choose the workflow it runs.`);
      else if (known.workflowIds && !known.workflowIds.has(workflowId)) problems.push(`The actor "${actorId}" runs the workflow "${workflowId}", which does not exist. Choose one of your workflows.`);
    }
    const roleProblem = (role, what) => problems.push(`The actor "${actorId}" ${what} "${role}", a column the board does not have. Use one of the roles: ${rolesText}.`);
    // A team works only where tickets start, so it cannot put a ticket past its creator's approval or a merge.
    const startOnly = (role, verb, preposition) => problems.push(`The team "${actorId}" may ${verb} tickets only ${preposition} ${list(START_ROLES)}, not ${preposition} "${role}".`);
    if (!Array.isArray(creates)) problems.push(`The actor "${actorId}" has a list of columns it creates tickets in.`);
    else for (const role of creates) if (!ROLES.includes(role)) roleProblem(role, "creates tickets in");
    else if (kind === "team" && !START_ROLES.includes(role)) startOnly(role, "create", "in");
    if (returnsTo !== null && !ROLES.includes(returnsTo)) roleProblem(returnsTo, "returns tickets to");
    else if (returnsTo !== null && kind === "team" && !START_ROLES.includes(returnsTo)) startOnly(returnsTo, "return", "to");
    if (typeof whenIdle !== "boolean") problems.push(`The actor "${actorId}" is woken when idle or not.`);
    const keptTakes = [];
    if (!Array.isArray(takes) || takes.length > LIMITS.takes) problems.push(`The actor "${actorId}" has a list of at most ${LIMITS.takes} triggers.`);
    else if (kind === "team") {
      for (const take of takes) {
        if (!isObject(take)) { problems.push(`A trigger of the actor "${actorId}" must be an object.`); continue; }
        const before = problems.length;
        if (!ROLES.includes(take.column)) roleProblem(take.column, "takes tickets in");
        if (!ROLES.includes(take.then)) roleProblem(take.then, "sends tickets on to");
        if (!keptTypes.includes(take.type)) problems.push(`The actor "${actorId}" takes "${take.type}" tickets, a type the board does not have.`);
        if (problems.length > before) continue;
        if (!START_ROLES.includes(take.column)) startOnly(take.column, "take", "from");
        if (NOT_THEN.includes(take.then)) problems.push(`The team "${actorId}" may not send ${take.type} tickets on to "${take.then}": a ticket gets there only through the board's own steps.`);
        else if (take.then === "done" && take.type !== "review") problems.push(`The team "${actorId}" may not send ${take.type} tickets on to "done": only a review goes straight to Done; the rest goes to Resolved for its creator to approve.`);
        if (problems.length > before) continue;
        const key = `${take.column}>${take.type}`;
        if (takers.has(key)) { problems.push(`Both "${takers.get(key)}" and "${actorId}" take ${take.type} tickets in "${take.column}". Leave one of them.`); continue; }
        takers.set(key, actorId);
        keptTakes.push({ column: take.column, type: take.type, then: take.then });
      }
    }
    keptActors.push({
      id: actorId, name: typeof label === "string" ? label.trim() || actorId : actorId, kind,
      workflowId: kind === "team" ? workflowId : null, creates: Array.isArray(creates) ? [...new Set(creates)] : [], returnsTo,
      takes: keptTakes, whenIdle: kind === "team" && whenIdle === true,
    });
  }
  const humans = keptActors.filter((actor) => actor.kind === "human").length;
  if (humans !== 1) problems.push(`The board needs one human actor; it has ${humans}.`);

  // Settings and source.
  const keptSettings = { ...DEFAULT_SETTINGS, ...settings };
  const whole = (n, min, max) => Number.isInteger(n) && n >= min && n <= max;
  if (typeof keptSettings.humanInTheLoop !== "boolean") problems.push("Human in the loop is on or off.");
  if (!whole(keptSettings.reviewLimit, 1, LIMITS.reviewLimit)) problems.push(`The review limit is a whole number from 1 to ${LIMITS.reviewLimit}.`);
  if (keptSettings.retryLimit !== null && !whole(keptSettings.retryLimit, 0, LIMITS.retryLimit)) problems.push(`The retry limit is none, or a whole number from 0 to ${LIMITS.retryLimit}.`);
  if (!whole(keptSettings.concurrency, 1, LIMITS.concurrency)) problems.push(`How many teams a board has at work at once is a whole number from 1 to ${LIMITS.concurrency}.`);
  const keptSource = {};
  for (const key of ["folder", "setup"]) {
    const field = source[key] ?? "";
    if (typeof field !== "string" || field.length > LIMITS[key]) problems.push(`The source's ${key} is text of at most ${LIMITS[key]} characters.`);
    keptSource[key] = typeof field === "string" ? field.trim() : "";
  }

  if (problems.length) return { board: null, problems };
  return {
    board: {
      id, name: name.trim() || "New board", columns: kept, types: keptTypes, actors: keptActors,
      settings: { humanInTheLoop: keptSettings.humanInTheLoop, reviewLimit: keptSettings.reviewLimit, retryLimit: keptSettings.retryLimit, concurrency: keptSettings.concurrency },
      source: keptSource,
    },
    problems: [],
  };
}

// Permissions.

/** The column a `return` aims at: the one the action names, or the actor's own. */
const returnTarget = (actor, action) => action.column ?? actor.returnsTo ?? null;

/** A refusal for `create`, or null. */
function decideCreate(board, state, actor, action) {
  const column = action.column ?? actor.creates[0] ?? null;
  if (actor.kind === "team") {
    const names = actor.creates.map((role) => columnName(board, role));
    if (!column || !actor.creates.includes(roleOf(column))) return REFUSALS.cannotCreateHere(columnName(board, column), names);
  }
  if (columnIndex(board, column) < 0) return REFUSALS.noColumn(column);
  if (["in-progress", ...CLOSED].includes(roleOf(column))) return REFUSALS.createClosed(columnName(board, column));
  if (!board.types.includes(action.ticketType)) return REFUSALS.unknownType(action.ticketType, board.types);
  if (!text(action.title, LIMITS.title)) return REFUSALS.needsTitle();
  if (action.description !== undefined && (typeof action.description !== "string" || action.description.length > LIMITS.description)) return REFUSALS.malformed("create");
  if (action.working !== undefined && action.working !== null && !ticketOf(state, action.working)) return REFUSALS.noTicket(action.working);
  if (action.parent !== undefined && action.parent !== null && !ticketOf(state, action.parent)) return REFUSALS.noTicket(action.parent);
  if (action.dependsOn !== undefined && (!Array.isArray(action.dependsOn) || !action.dependsOn.every((id) => typeof id === "string"))) return REFUSALS.malformed("create");
  const parent = parentFor(state, action);
  // An issue filed from a ticket makes that ticket wait for it, so it cannot wait for that ticket in turn.
  const working = filedFrom(state, actor, action);
  if (working && (action.dependsOn ?? []).includes(working.id)) return REFUSALS.issueOnWorking(working.id);
  return dependencyProblem(state, `T-${state.counters.ticket + 1}`, action.dependsOn ?? [], parent, true);
}

/** The ticket an issue a `create` makes is filed from: the ticket the creating team works on, which then waits for the issue; or null. */
function filedFrom(state, actor, action) {
  const working = action.working ? ticketOf(state, action.working) : null;
  return action.ticketType === "issue" && working && working.assignee === actor.id && actor.kind === "team" ? working : null;
}

/**
 * The dependencies a `create` by `actor` (an id or an actor) names that the board already holds another way, as
 * `{ id, held }` in the order given: held `ancestor`, a ticket the new ticket will be under (`parentFor`,
 * `ancestorsOf`); held `waits`, for an issue a team files from the ticket it works on, that ticket, which will wait
 * for the issue (`filedFrom`). The rules refuse them (`dependencyAncestor`, `issueOnWorking`); the board's tools
 * leave them out of what they create, and say so.
 */
export function heldDependencies(board, state, actor, action) {
  const found = asActor(board, actor);
  const working = found ? filedFrom(state, found, action) : null;
  const ancestors = ancestorsOf(state, parentFor(state, action));
  const held = [];
  for (const id of action.dependsOn ?? []) {
    if (working && id === working.id) held.push({ id, held: "waits" });
    else if (ancestors.includes(id)) held.push({ id, held: "ancestor" });
  }
  return held;
}

/** The parent of a ticket an action creates: the one it names, or, for a team working on a ticket, that ticket's parent, or the ticket itself when it has none. */
function parentFor(state, action) {
  if (action.parent !== undefined) return action.parent;
  const working = action.working ? ticketOf(state, action.working) : null;
  return working ? (working.parent ?? working.id) : null;
}

/**
 * Whether an actor holds a ticket: the team whose advance left it waiting In progress, unassigned, for the tickets
 * under it (`holder`). Its holder may ask its creator about it, as its assignee may.
 */
const holds = (ticket, actor) => roleOf(ticket.column) === "in-progress" && ticket.assignee === null && ticket.holder === actor.id;

/** The person's only actions on a ticket in User review: approve, send back, and a note (spec-notes, "Human in the loop"). */
const USER_REVIEW_ACTIONS = ["note", "user-approve", "user-reject"];

/** Why `actor` may not do `action` on `ticket` as it stands, without the "instead" part; null when it may. */
function why(board, state, ticket, actor, action) {
  const type = action.type;
  const human = actor.kind === "human";
  const role = roleOf(ticket.column);
  if (human && role === "user-review" && !USER_REVIEW_ACTIONS.includes(type)) return { text: REFUSALS.userReviewOnly(ticket), instead: true };
  if (type === "move") {
    if (!human) return { text: REFUSALS.humanOnly("move a ticket by hand") };
    if (columnIndex(board, action.column) < 0) return { text: REFUSALS.noColumn(action.column) };
    if (action.column === ticket.column) return { text: REFUSALS.alreadyThere(ticket, columnName(board, ticket.column)) };
    if (roleOf(action.column) === "in-progress") return { text: REFUSALS.moveInProgress(ticket) };
    return null;
  }
  if (type === "note") {
    const involved = human || ticket.assignee === actor.id || ticket.creator === actor.id || childrenOf(state, ticket.id).some((child) => child.assignee === actor.id);
    if (!involved) return { text: REFUSALS.notInvolved(ticket, actorWords(board, ticket.assignee), actorWords(board, ticket.creator)), instead: true };
    if (action.kind !== undefined && !WRITTEN_KINDS.includes(action.kind)) return { text: REFUSALS.noteKind(action.kind) };
    if (!text(action.note, LIMITS.note)) return { text: REFUSALS.needsNote("note") };
    return null;
  }
  if (isClosed(ticket)) return { text: REFUSALS.closed(ticket, columnName(board, ticket.column)) };
  if (type === "user-approve" || type === "user-reject") {
    if (!human) return { text: REFUSALS.humanOnly(PHRASES[type]) };
    if (role !== "user-review") return { text: REFUSALS.wrongColumn(ticket, columnName(board, ticket.column), type, [columnName(board, "user-review")]), instead: true };
  } else if (["advance", "ask", "return"].includes(type)) {
    if (type === "ask" && role === "feedback") return { text: REFUSALS.alreadyThere(ticket, columnName(board, ticket.column)), instead: true };
    if (!human && ticket.assignee !== actor.id && !(type === "ask" && holds(ticket, actor))) return { text: REFUSALS.notAssignee(ticket, type, actorWords(board, ticket.assignee)), instead: true };
    if (type === "advance") {
      const take = human ? (triggerOf(actorOf(board, ticket.assignee), ticket) ?? takerOf(board, ticket)?.take) : triggerOf(actor, ticket);
      if (!take) return { text: REFUSALS.noNext(ticket) };
      // A ticket that would wait In progress for nothing: no peer review is made for it, and it has no tickets under it.
      const reviewed = ticket.type === "review" || (REVIEWED.includes(ticket.type) && hasReviewer(board));
      if (!reviewed && roleOf(take.then) === "in-progress" && !childrenOf(state, ticket.id).length) return { text: REFUSALS.noChildren(ticket) };
    }
    if (type === "return") {
      // A team with no column to return to asks instead; a return goes only where another team picks the ticket up.
      if (!human && actor.returnsTo === null) return { text: REFUSALS.noReturn() };
      const target = returnTarget(actor, action);
      if (!target) return { text: REFUSALS.noReturn() };
      if (columnIndex(board, target) < 0) return { text: REFUSALS.noColumn(target) };
      if (columnIndex(board, target) > columnIndex(board, ticket.column)) return { text: REFUSALS.returnForward(ticket, columnName(board, target)) };
      if (!human && columnIndex(board, target) < columnIndex(board, actor.returnsTo)) return { text: REFUSALS.returnTooFar(ticket, columnName(board, target), columnName(board, actor.returnsTo)) };
      const takers = board.actors.filter((other) => other.kind === "team" && other.takes.some((take) => take.column === roleOf(target) && take.type === ticket.type));
      if (!takers.some((other) => other.id !== actor.id)) return { text: (takers.length ? REFUSALS.returnToSelf : REFUSALS.returnNowhere)(ticket, columnName(board, target)) };
      if (target === ticket.column) return { text: REFUSALS.alreadyThere(ticket, columnName(board, target)) };
    }
  } else if (["approve", "reopen", "cancel"].includes(type)) {
    if (!human && ticket.creator !== actor.id) return { text: REFUSALS.notCreator(ticket, type, actorWords(board, ticket.creator)), instead: true };
    const from = type === "approve" ? ["resolved"] : type === "reopen" ? ["resolved", "feedback"] : null;
    if (from && !from.includes(role)) return { text: REFUSALS.wrongColumn(ticket, columnName(board, ticket.column), type, from.map((id) => columnName(board, id))), instead: true };
    // A ticket that waits for the issues filed on it comes back to its creator once they are in; the person may still decide.
    const unmet = type === "approve" && !human ? unmetOf(state, ticket) : [];
    if (unmet.length) return { text: REFUSALS.waitsToApprove(ticket, unmet) };
  }
  if (NOTE_VERBS[type] && !text(action.note, LIMITS.note)) return { text: REFUSALS.needsNote(NOTE_VERBS[type]) };
  if (action.note !== undefined && action.note !== null && (typeof action.note !== "string" || action.note.length > LIMITS.note)) return { text: REFUSALS.malformed(type) };
  return null;
}

/** A refusal for one of the server's actions, or null. */
function decideSystem(board, state, ticket, actor, action) {
  const { type } = action;
  if (type === "take") {
    if (!actor || !triggerOf(actor, ticket)) return REFUSALS.noTrigger(ticket, actorWords(board, action.actor), columnName(board, ticket.column));
    if (isClosed(ticket)) return REFUSALS.closed(ticket, columnName(board, ticket.column));
    if (ticket.assignee && ticket.assignee !== actor.id) return REFUSALS.takenByOther(ticket, actorWords(board, ticket.assignee));
    if (!isReady(state, ticket)) return REFUSALS.notReady(ticket, [...unmetOf(state, ticket), ...storyWaitsOf(state, ticket)]);
    if (pastLimit(ticket.attempts, board.settings.retryLimit)) return REFUSALS.triedTooOften(ticket);
    return null;
  }
  if (type === "branch") return text(action.branch, LIMITS.branch) ? null : REFUSALS.malformed(type);
  if (type === "merge-done") return roleOf(ticket.column) === "done" ? null : REFUSALS.notDone(ticket);
  if (type === "merge-held") return text(action.note, LIMITS.note) ? null : REFUSALS.malformed(type);
  if (type === "merge-ticket") {
    if (roleOf(ticket.column) !== "done") return REFUSALS.notDone(ticket);
    const open = childrenOf(state, ticket.id).find((child) => child.type === "merge" && !isClosed(child));
    return open ? REFUSALS.mergeOpen(ticket, open.id) : null;
  }
  if (type === "snapshot") return actor && typeof action.session === "string" && action.session && (action.run === undefined || action.run === null || typeof action.run === "string") ? null : REFUSALS.malformed(type);
  if (type === "call") {
    const tokens = action.tokens ?? { input: 0, output: 0 };
    const counts = isObject(tokens) && [tokens.input ?? 0, tokens.output ?? 0].every((n) => Number.isFinite(n) && n >= 0);
    return actor && typeof action.run === "string" && ["fresh", "resumed"].includes(action.start) && counts && (action.cost === undefined || action.cost === null || Number.isFinite(action.cost)) ? null : REFUSALS.malformed(type);
  }
  return null;
}

/**
 * The permission part of an action alone: null when `actor` (an id or an actor) may do `action` on `ticket` (null
 * for `create`) as the board stands, or `{ refusal }`, a sentence that says why and what the actor may do instead.
 * The human may do anything an action allows, except in User review, where the person approves, sends back, or adds
 * a note, and nothing else; what binds teams is the architecture's table: the assignee advances, asks its creator,
 * and returns; the creator approves, reopens, and cancels, and only the creator cancels; either adds notes; only the
 * person decides on User review and moves a card by hand. A ticket's holder may also ask its creator (`holds`), and a
 * creator may not approve a ticket that waits for tickets not in its branch.
 */
export function decide(board, state, ticket, actor, action) {
  const found = asActor(board, actor);
  const actorId = typeof actor === "string" ? actor : actor?.id;
  if (SYSTEM_ACTIONS.includes(action.type)) {
    if (action.type === "attempt") return null;
    const refusal = decideSystem(board, state, ticket, found, { ...action, actor: actorId });
    return refusal ? { refusal } : null;
  }
  if (!found) return { refusal: REFUSALS.noActor(actorId) };
  if (action.type === "create") {
    const refusal = decideCreate(board, state, found, action);
    return refusal ? { refusal } : null;
  }
  if (!ACTIONS.includes(action.type)) return { refusal: REFUSALS.unknownAction(action.type) };
  const reason = why(board, state, ticket, found, action);
  if (!reason) return null;
  if (!reason.instead) return { refusal: reason.text };
  const others = allowedActions(board, state, ticket, found).filter((type) => type !== action.type);
  return { refusal: `${reason.text} ${instead(others)}` };
}

/** The actions, in the order of `ACTIONS`, that an actor (an id or an actor) may do on a ticket as it stands. */
export function allowedActions(board, state, ticket, actor) {
  const found = asActor(board, actor);
  if (!found || !ticket) return [];
  const otherColumn = board.columns.find((column) => column.id !== ticket.column)?.id;
  return ACTIONS.filter((type) => {
    if (type === "create") return false;
    if (type === "return") return returnTargets(board, state, ticket, found).length > 0;
    return !why(board, state, ticket, found, { type, note: "note", column: type === "move" ? otherColumn : undefined });
  });
}

/** The columns, in the board's order, an actor (an id or an actor) may return a ticket to as it stands. */
export function returnTargets(board, state, ticket, actor) {
  const found = asActor(board, actor);
  if (!found || !ticket) return [];
  return board.columns.map((column) => column.id).filter((column) => !why(board, state, ticket, found, { type: "return", note: "note", column }));
}

// Effects.

/** The assignee a ticket takes when it enters a column: its creator in Resolved and Feedback, the human in User review, nobody elsewhere. */
function assigneeFor(board, ticket, column) {
  const role = roleOf(column);
  if (role === "resolved" || role === "feedback") return ticket.creator;
  if (role === "user-review") return humanOf(board).id;
  return null;
}

/** One action's work on a copy of the state: the events it adds, and the tickets it touched. */
class Change {
  constructor(board, state, action) {
    this.board = board;
    this.state = state;
    this.action = action;
    this.at = action.at ?? null;
    this.actor = action.actor ?? "system";
    this.events = [];
    this.touched = new Set();
    /** The tickets this action cancelled, in order: their open dependents are freed once it is done (`free`). */
    this.cancelled = [];
  }

  event(type, ticket, fields = {}) {
    this.events.push({ type, at: this.at, actor: this.actor, ticket, ...fields });
  }

  touch(ticket) {
    this.touched.add(ticket.id);
  }

  /** The ticket enters a column: a new arrival, and the assignee and hold that column gives; it loses its holder when it leaves In progress. */
  enter(ticket, column, assignee = assigneeFor(this.board, ticket, column)) {
    const from = ticket.column;
    ticket.column = column;
    ticket.arrival = ++this.state.counters.arrival;
    ticket.held = roleOf(column) === "user-review" ? "user-review" : null;
    if (roleOf(column) !== "in-progress") ticket.holder = null;
    // A ticket sent to Feedback remembers where it was, to go back there when it is reopened.
    if (from !== column && roleOf(column) === "feedback") ticket.feedbackFrom = from;
    this.event("moved", ticket.id, { from, to: column });
    this.assign(ticket, assignee);
    this.touch(ticket);
    if (from !== column && roleOf(column) === "done") this.enteredDone(ticket);
    if (from !== column && roleOf(column) === "cancelled") {
      this.cancelled.push(ticket.id);
      this.cancelChildren(ticket);
    }
  }

  assign(ticket, assignee) {
    if (ticket.assignee === assignee) return;
    ticket.assignee = assignee;
    this.event("assigned", ticket.id, { assignee });
    this.touch(ticket);
  }

  note(ticket, kind, textValue, actor = this.actor, fields = {}) {
    this.event("note", ticket.id, { note: { at: this.at, actor, kind, text: textValue, ...fields } });
    this.touch(ticket);
  }

  /**
   * Done authorizes the merge: a merge ticket's parent is merged; another ticket with a branch asks for its merge,
   * into its parent's branch, or the board's when it has no parent. When its parent has no branch yet, it waits for
   * one (`merge-waits`), and recording the parent's branch asks for the merge then.
   */
  enteredDone(ticket) {
    const parent = ticket.parent ? ticketOf(this.state, ticket.parent) : null;
    if (ticket.type === "merge") {
      if (parent && roleOf(parent.column) === "done") this.enter(parent, "merged");
      return;
    }
    if (!ticket.branch) return;
    if (!parent) this.event("merge", ticket.id, { branch: ticket.branch, into: null });
    else if (parent.branch) this.event("merge", ticket.id, { branch: ticket.branch, into: parent.branch });
    else this.event("merge-waits", ticket.id, { branch: ticket.branch, parent: parent.id });
  }

  cancelChildren(ticket) {
    for (const child of childrenOf(this.state, ticket.id)) if (!isClosed(child)) this.enter(child, "cancelled");
  }

  /**
   * A new ticket in `column`: the next id and arrival, its creator, the call that created it (`createdIn`: the
   * action's run, unless given), and its text in the event.
   */
  create({ type, title, column, creator, parent = null, dependsOn = [], description = "", createdIn = this.action.run ?? null, snapshots = {} }) {
    const id = `T-${++this.state.counters.ticket}`;
    const ticket = {
      id, type, title, column, creator, assignee: null, parent, dependsOn: [...dependsOn],
      arrival: ++this.state.counters.arrival, revision: 0, attempts: 0, branch: null, held: null, snapshots, createdAt: this.at, updatedAt: this.at,
      createdIn, approvedIn: null, begun: false, holder: null,
    };
    this.state.tickets.push(ticket);
    this.event("created", id, { column, description });
    this.touch(ticket);
    const assignee = assigneeFor(this.board, ticket, column);
    if (assignee) {
      ticket.assignee = assignee;
      ticket.held = roleOf(column) === "user-review" ? "user-review" : null;
      this.event("assigned", id, { assignee });
    }
    return ticket;
  }

  /**
   * A cancelled ticket can never be met, so the open tickets that waited for one stop waiting for it, each with an
   * event of its own (`freed`) and a system note. Done once every ticket the action cancels is cancelled, so that a
   * ticket cancelled with it is left as it is.
   */
  free() {
    for (const cancelled of this.cancelled) {
      for (const ticket of this.state.tickets) {
        if (isClosed(ticket) || !ticket.dependsOn.includes(cancelled)) continue;
        ticket.dependsOn = ticket.dependsOn.filter((id) => id !== cancelled);
        this.event("freed", ticket.id, { from: cancelled, dependsOn: [...ticket.dependsOn] });
        this.note(ticket, "system", freedNote(ticket, cancelled), "system");
      }
    }
    this.cancelled = [];
  }

  /**
   * A story resolves when its children are done: a ticket waiting In progress, unassigned, whose children are all
   * finished (merged, cancelled, or done with nothing left to merge), and not all cancelled, goes to Resolved,
   * assigned to its creator. When they were all cancelled, nothing is left to finish it: it goes to Feedback for its
   * creator, with a system note. Repeated until nothing changes, since one resolution may finish another's children.
   */
  settle() {
    this.free();
    for (let changed = true; changed;) {
      changed = false;
      for (const ticket of this.state.tickets) {
        if (roleOf(ticket.column) !== "in-progress" || ticket.assignee !== null) continue;
        const children = childrenOf(this.state, ticket.id);
        if (!children.length || !children.every(finished)) continue;
        if (children.every((child) => roleOf(child.column) === "cancelled")) {
          this.note(ticket, "system", allCancelledNote(ticket), "system");
          this.enter(ticket, "feedback");
        } else this.enter(ticket, "resolved");
        changed = true;
      }
    }
    for (const id of this.touched) {
      const ticket = ticketOf(this.state, id);
      ticket.revision += 1;
      ticket.updatedAt = this.at;
    }
  }
}

/** Whether the board has a team that takes review tickets in To do, so that development and issues get peer review. */
const hasReviewer = (board) => board.actors.some((actor) => actor.kind === "team" && actor.takes.some((take) => take.column === "todo" && take.type === "review"));

/**
 * The column a ticket's work is taken from: the column of the trigger that sends its type to In progress (where the
 * team that breaks it down takes it), else of one that takes it from To do, else of any that takes its type, else To
 * do. A ticket a team took into In progress goes back there; a ticket reopened from Resolved goes there too.
 */
function takenFrom(board, ticket) {
  const takes = board.actors.filter((actor) => actor.kind === "team").flatMap((actor) => actor.takes).filter((take) => take.type === ticket.type);
  return (takes.find((take) => roleOf(take.then) === "in-progress") ?? takes.find((take) => take.column === "todo") ?? takes[0])?.column ?? "todo";
}

/**
 * Where a reopened ticket goes back to its work, which is unfinished work, not a new request. From Resolved: the
 * column it is taken from (`takenFrom`). From Feedback: the column it was in when it was sent there (`feedbackFrom`),
 * so that the team that asked gets it back: a column where tickets start, or one of the board's own; else (In
 * progress, User review, Resolved, a column the board no longer has, or none for a ticket created in Feedback) the
 * column it is taken from.
 */
function reopenTarget(board, ticket) {
  const was = roleOf(ticket.column) === "feedback" ? ticket.feedbackFrom : null;
  if (was && columnIndex(board, was) >= 0 && (START_ROLES.includes(roleOf(was)) || roleOf(was) === NO_ROLE)) return was;
  return takenFrom(board, ticket);
}

/** A team other than the ticket's creator hands the ticket over: from then on it is work in flight (`begun`). */
const handOver = (ticket, actor) => {
  if (actor.kind === "team" && actor.id !== ticket.creator) ticket.begun = true;
};

/**
 * The saved contexts a new peer review round carries: those on the newest closed review ticket of the same ticket,
 * but for the new review's creator, whose context of the earlier round is not this one's.
 */
function carriedSnapshots(state, ticket, creator) {
  const last = childrenOf(state, ticket.id).filter((child) => child.type === "review" && isClosed(child)).sort((a, b) => numberOf(b.id) - numberOf(a.id))[0];
  return Object.fromEntries(Object.entries(last?.snapshots ?? {}).filter(([actor]) => actor !== creator).map(([actor, saved]) => [actor, { ...saved }]));
}

const EFFECTS = {
  create(change, _ticket, actor, action) {
    const { state } = change;
    const column = action.column ?? actor.creates[0];
    const created = change.create({
      type: action.ticketType, title: action.title.trim(), column, creator: actor.id, parent: parentFor(state, action),
      dependsOn: action.dependsOn ?? [], description: action.description ?? "",
    });
    delete state.idle[actor.id];
    // An issue filed from a ticket: the ticket the team works on now depends on it, and stays with the team, which
    // may file more, write its note, and give its verdict; an advance then sends it back to wait (`advance`).
    const working = action.working ? ticketOf(state, action.working) : null;
    if (created.type === "issue" && working && working.assignee === actor.id && actor.kind === "team") {
      const dependsOn = [...working.dependsOn, created.id];
      const problem = dependencyProblem(state, working.id, dependsOn, working.parent);
      if (problem) return problem;
      working.dependsOn = dependsOn;
      change.event("dependency", working.id, { dependsOn });
      change.touch(working);
    }
    return null;
  },
  advance(change, ticket, actor, action) {
    const { board, state } = change;
    const by = actor.kind === "human" ? (actorOf(board, ticket.assignee) ?? takerOf(board, ticket)?.actor) : actor;
    const take = triggerOf(by, ticket) ?? takerOf(board, ticket)?.take;
    const words = text(action.note, LIMITS.note);
    handOver(ticket, actor);
    // A team's ticket that depends on tickets not in the branch yet (the issues it filed) does not go on: it goes back,
    // unassigned, to the column it was taken from, and comes back to the same team when they are in the branch.
    const unmet = unmetOf(state, ticket);
    const holder = actorOf(board, ticket.assignee);
    if (unmet.length && holder?.kind === "team") {
      const back = roleOf(ticket.column) === "in-progress" ? takenFrom(board, ticket) : ticket.column;
      if (words) change.note(ticket, "note", words);
      change.note(ticket, "system", WAIT_NOTE(ticket, unmet, columnName(board, back), holder.name), "system", { waits: unmet });
      change.event("waits", ticket.id, { dependsOn: unmet });
      change.enter(ticket, back, null);
      return null;
    }
    if (ticket.type === "review") {
      // An approved peer review is done, and its ticket goes on to Resolved.
      if (words) change.note(ticket, "approval", words);
      change.enter(ticket, "done", null);
      const parent = ticket.parent ? ticketOf(state, ticket.parent) : null;
      if (parent && roleOf(parent.column) === "in-progress" && parent.assignee === null) {
        change.note(parent, "approval", `Peer review ${ticket.id} approved${words ? `: ${words}` : "."}`);
        change.enter(parent, "resolved");
      }
      return null;
    }
    if (words) change.note(ticket, "note", words);
    if (REVIEWED.includes(ticket.type) && hasReviewer(board)) {
      // Peer review: the ticket waits In progress, unassigned, held by the team that advanced it, for a review ticket
      // under it; a new round carries the reviewer's context from the round before.
      if (roleOf(ticket.column) !== "in-progress") change.enter(ticket, "in-progress", null);
      else change.assign(ticket, null);
      const creator = by?.id ?? actor.id;
      change.create({ type: "review", title: `Review ${ticket.id}: ${ticket.title}`.slice(0, LIMITS.title), column: "todo", creator, parent: ticket.id, snapshots: carriedSnapshots(state, ticket, creator) });
    } else change.enter(ticket, take.then);
    if (roleOf(ticket.column) === "in-progress" && ticket.assignee === null) ticket.holder = by?.id ?? null;
    return null;
  },
  ask(change, ticket, actor, action) {
    const words = text(action.note, LIMITS.note);
    change.note(ticket, "question", words);
    handOver(ticket, actor);
    if (ticket.type === "review") {
      // A peer review that asks is done, and the ticket it reviews goes back to its holder, where it was taken from,
      // with the reviewer's points; it answers each one and advances it, which makes the next round.
      change.enter(ticket, "done", null);
      const parent = ticket.parent ? ticketOf(change.state, ticket.parent) : null;
      if (parent && roleOf(parent.column) === "in-progress" && parent.assignee === null) {
        change.note(parent, "question", `Peer review ${ticket.id} asks: ${words}`);
        parent.attempts = 0;
        change.enter(parent, takenFrom(change.board, parent), null);
      }
      return null;
    }
    change.enter(ticket, "feedback");
    return null;
  },
  return(change, ticket, actor, action) {
    change.note(ticket, "return", text(action.note, LIMITS.note));
    handOver(ticket, actor);
    change.enter(ticket, returnTarget(actor, action), null);
    return null;
  },
  approve(change, ticket, actor, action) {
    const words = text(action.note, LIMITS.note);
    if (words) change.note(ticket, "approval", words);
    ticket.approvedIn = action.run ?? null;
    // The human in the loop decides on what a team approved; what the person approves is decided already.
    if (change.board.settings.humanInTheLoop && !ticket.parent && actor.kind !== "human") {
      // The human in the loop: a ticket with no parent waits for the person, and its creator is done with it.
      change.enter(ticket, "user-review");
      change.event("told", ticket.id, { to: ticket.creator, text: toldDone(ticket) });
      return null;
    }
    change.enter(ticket, "done", null);
    return null;
  },
  reopen(change, ticket, _actor, action) {
    change.note(ticket, "reopen", text(action.note, LIMITS.note));
    change.enter(ticket, reopenTarget(change.board, ticket), null);
    return null;
  },
  cancel(change, ticket, _actor, action) {
    const words = text(action.note, LIMITS.note);
    if (words) change.note(ticket, "note", words);
    change.enter(ticket, "cancelled", null);
    return null;
  },
  note(change, ticket, _actor, action) {
    change.note(ticket, action.kind ?? "note", text(action.note, LIMITS.note));
    return null;
  },
  "user-approve"(change, ticket, _actor, action) {
    const words = text(action.note, LIMITS.note);
    if (words) change.note(ticket, "approval", words);
    change.enter(ticket, "done", null);
    return null;
  },
  "user-reject"(change, ticket, _actor, action) {
    change.note(ticket, "question", text(action.note, LIMITS.note));
    change.enter(ticket, "feedback");
    return null;
  },
  move(change, ticket, _actor, action) {
    const words = text(action.note, LIMITS.note);
    if (words) change.note(ticket, "note", words);
    change.enter(ticket, action.column);
    return null;
  },
  take(change, ticket, actor) {
    // Taking is not an arrival: the ticket keeps its place in the queue's order, so a restart finds its run.
    if (roleOf(ticket.column) === "todo") {
      change.event("moved", ticket.id, { from: ticket.column, to: "in-progress" });
      ticket.column = "in-progress";
      change.touch(ticket);
    }
    change.assign(ticket, actor.id);
    return null;
  },
  branch(change, ticket, _actor, action) {
    ticket.branch = action.branch.trim();
    change.event("branch", ticket.id, { branch: ticket.branch });
    change.touch(ticket);
    // The tickets under it that were done and waited for this branch are merged into it now.
    for (const child of childrenOf(change.state, ticket.id)) {
      if (roleOf(child.column) !== "done" || !child.branch || child.type === "merge") continue;
      if (childrenOf(change.state, child.id).some((merge) => merge.type === "merge" && !isClosed(merge))) continue;
      change.event("merge", child.id, { branch: child.branch, into: ticket.branch });
    }
    return null;
  },
  "merge-done"(change, ticket) {
    change.enter(ticket, "merged", null);
    return null;
  },
  /** A merge the server could not do now (the person's uncommitted changes are in its way): said on the ticket. */
  "merge-held"(change, ticket, _actor, action) {
    change.note(ticket, "system", text(action.note, LIMITS.note), "system");
    return null;
  },
  "merge-ticket"(change, ticket) {
    // The merge is a creation of the call that approved the ticket.
    change.create({ type: "merge", title: `Merge ${ticket.id}: ${ticket.title}`.slice(0, LIMITS.title), column: "todo", creator: ticket.creator, parent: ticket.id, createdIn: ticket.approvedIn });
    return null;
  },
  snapshot(change, ticket, actor, action) {
    ticket.snapshots[actor.id] = { session: action.session, run: action.run ?? null };
    change.event("snapshot", ticket.id, { of: actor.id, session: action.session, run: action.run ?? null });
    change.touch(ticket);
    return null;
  },
  call(change, ticket, actor, action) {
    const tokens = { input: action.tokens?.input ?? 0, output: action.tokens?.output ?? 0 };
    change.event("call", ticket.id, { call: { run: action.run, actor: actor.id, start: action.start, tokens, cost: action.cost ?? null, at: change.at } });
    return null;
  },
  attempt(change, ticket, actor, action) {
    if (!ticket) {
      // An idle run that created nothing.
      change.state.idle[actor.id] = (change.state.idle[actor.id] ?? 0) + 1;
      change.event("attempt", null, { of: actor.id, attempts: change.state.idle[actor.id] });
      return null;
    }
    // A run that ended without a verdict, on a ticket still as it was when the run started; anything else changed nothing.
    if (ticket.assignee !== actor.id || ticket.arrival !== action.arrival || isClosed(ticket)) return null;
    // A creator's review stays with it where it is; any other ticket goes back, unassigned, to where it was taken from.
    const reviewing = ["resolved", "feedback"].includes(roleOf(ticket.column));
    const back = roleOf(ticket.column) === "in-progress" ? takenFrom(change.board, ticket) : ticket.column;
    // A ticket that waits for tickets not in the branch yet (the issues its call filed) is handed over, not tried: no
    // attempt is counted, and it waits for them, said as an advance says it; it comes back to the same team when
    // they are in its branch.
    const unmet = unmetOf(change.state, ticket);
    if (unmet.length) {
      ticket.begun = true;
      change.note(ticket, "system", WAIT_NOTE(ticket, unmet, columnName(change.board, back), actor.name), "system", { waits: unmet });
      change.event("waits", ticket.id, { dependsOn: unmet });
      change.enter(ticket, back, reviewing ? actor.id : null);
      return null;
    }
    ticket.attempts += 1;
    change.event("attempt", ticket.id, { of: actor.id, attempts: ticket.attempts });
    if (pastLimit(ticket.attempts, change.board.settings.retryLimit)) {
      // Tried too often: it stays where it is, with whoever has it, and is offered to nobody (`workFor`) until the
      // person moves it or its creator decides; the board says so, here and in `waitsOf`.
      change.note(ticket, "system", triedNote(ticket, actorWords(change.board, actor.id), ticket.attempts), "system");
      return null;
    }
    change.enter(ticket, back, reviewing ? actor.id : null);
    return null;
  },
};

/** The verdicts: actions after which a ticket's count of runs without a verdict starts again. */
const VERDICTS = ["advance", "ask", "return", "approve", "reopen", "cancel", "user-approve", "user-reject", "move"];

/**
 * Every change to a board: `{ state, events }`, the new state (the one given is left as it is) and what happened,
 * or `{ refusal }`, a sentence that says why and what the actor may do instead. An action is `{ type, actor, at,
 * ticket?, revision?, ... }`; a `revision` that is not the ticket's current one is refused, and an action without
 * one is applied to the ticket as it stands: the API (W2) requires it on the person's requests, while agents act
 * through the server on the ticket their run was given. A new ticket's type is `ticketType`. The text of tickets is
 * not in the state: events carry it (`created` the description, `note` a note, `call` a call) for the server to
 * keep. Events the server acts on: `merge` (a ticket with a branch entered Done, or the branch its done ticket
 * waited for was recorded: merge `branch` into `into`, or into the board's branch when `into` is null, then answer
 * `merge-done` or `merge-ticket`), `merge-waits` (a done ticket's parent has no branch yet: cut it and answer
 * `branch` on the parent), and `told`.
 */
export function apply(board, state, action) {
  if (!isObject(action) || typeof action.type !== "string") return { refusal: REFUSALS.malformed("board") };
  const { type } = action;
  if (!ACTIONS.includes(type) && !SYSTEM_ACTIONS.includes(type)) return { refusal: REFUSALS.unknownAction(type) };
  // Every action a run acts carries the run (`run`, a run's id), which the tickets it creates record.
  if (action.run !== undefined && action.run !== null && (typeof action.run !== "string" || action.run.length > LIMITS.id)) return { refusal: REFUSALS.malformed(type) };
  const draft = structuredClone(state);
  let ticket = null;
  if (type !== "create" && !(type === "attempt" && action.ticket === null)) {
    ticket = ticketOf(draft, action.ticket);
    if (!ticket) return { refusal: REFUSALS.noTicket(action.ticket) };
    if (action.revision !== undefined && action.revision !== ticket.revision) return { refusal: REFUSALS.stale(ticket, action.revision) };
  }
  const actor = actorOf(board, action.actor);
  if (!actor && !["branch", "merge-done", "merge-ticket", "merge-held"].includes(type)) {
    return { refusal: type === "take" ? REFUSALS.noTrigger(ticket, actorWords(board, action.actor), columnName(board, ticket.column)) : REFUSALS.noActor(action.actor) };
  }
  if (type === "attempt" && actor.kind !== "team") return { refusal: REFUSALS.malformed(type) };
  const decision = decide(board, draft, ticket, actor ?? action.actor, action);
  if (decision) return decision;
  const change = new Change(board, draft, action);
  if (ticket && VERDICTS.includes(type)) ticket.attempts = 0;
  const refusal = EFFECTS[type](change, ticket, actor, action);
  if (refusal) return { refusal };
  change.settle();
  return { state: draft, events: change.events };
}

// The queue.

/** The queue's last rank: tickets whose last call ended without a verdict, taken in turn by arrival. */
const TRIED = 3;

/**
 * The items that could run now, in order: `{ kind, ticket, actor, arrival }`. One maxim orders them, finish before
 * starting, read over what each ticket does to the work (`WORK_OF`): rank 0 is work in flight, a creator's `review`
 * of a ticket that came back to it and a `take` of a ticket a team has handed over at least once (`begun`); rank 1 a
 * `take` of work on what is built, a merge and a ticket that checks or fixes; rank 2 any other `take`. Within a rank,
 * the oldest story first (the number of the ticket's root: ids are the order of creation), then the oldest arrival.
 * A ticket whose last call ended without a verdict (`attempts`) is not finishing anything: it goes behind all of
 * these, by arrival alone, so a ticket that never gets a verdict holds no other back, and no limit is needed for it.
 * Last, the idle triggers in the order of the board's actors. `runs` are the board's runs, active and finished, as
 * `{ ticket, arrival, actor, active }`; an item whose team or whose ticket has an active run is left out, so two
 * calls never share a team or a ticket. The three kinds:
 * - `take`: a ticket in a column and of a type a team takes, ready, not assigned to another actor, with no run
 *   recorded for this arrival (a ticket a team took and that no run carried yet is offered to it again);
 * - `review`: a ticket in Resolved or Feedback assigned to the team that created it, ready, with no run for this arrival;
 * - `idle`: a whenIdle team with no open ticket of its own (one held in User review is no longer its own), unless,
 *   with the human in the loop, `reviewLimit` tickets wait in User review, or its idle runs that created nothing
 *   are more than `retryLimit`.
 * A ticket that waits is offered to nobody, its creator included: one not ready (`isReady`), one under a story in
 * Feedback, and one tried more than `retryLimit` times without a verdict (a null `retryLimit` is no limit).
 */
export function workFor(board, state, runs = []) {
  const active = runs.filter((item) => item.active);
  const busy = (actor, ticket) => active.some((item) => item.actor === actor || (ticket !== null && item.ticket === ticket));
  const ran = new Set(runs.map((item) => `${item.ticket}@${item.arrival}`));
  const { retryLimit, reviewLimit, humanInTheLoop } = board.settings;
  const items = [];
  for (const ticket of state.tickets) {
    if (isClosed(ticket) || pastLimit(ticket.attempts, retryLimit) || ran.has(`${ticket.id}@${ticket.arrival}`)) continue;
    if (!isReady(state, ticket) || questionAbove(state, ticket)) continue;
    const owner = actorOf(board, ticket.assignee);
    const root = numberOf(ancestorsOf(state, ticket.parent).at(-1) ?? ticket.id);
    let rank;
    let item;
    if (["resolved", "feedback"].includes(roleOf(ticket.column)) && owner?.kind === "team" && ticket.assignee === ticket.creator) {
      rank = 0;
      item = { kind: "review", ticket: ticket.id, actor: owner.id, arrival: ticket.arrival };
    } else {
      const taker = takerOf(board, ticket);
      if (!taker) continue;
      const work = workOf(ticket.type);
      rank = ticket.begun ? 0 : work === "merge" || work === "checks" || work === "fixes" ? 1 : 2;
      item = { kind: "take", ticket: ticket.id, actor: taker.actor.id, arrival: ticket.arrival };
    }
    if (ticket.attempts > 0) rank = TRIED;
    if (!busy(item.actor, item.ticket)) items.push({ rank, root, item });
  }
  const queue = items.sort((a, b) => a.rank - b.rank || (a.rank === TRIED ? 0 : a.root - b.root) || a.item.arrival - b.item.arrival).map((entry) => entry.item);
  const waiting = state.tickets.filter((ticket) => roleOf(ticket.column) === "user-review").length;
  for (const actor of board.actors) {
    if (actor.kind !== "team" || !actor.whenIdle || busy(actor.id, null)) continue;
    if (state.tickets.some((ticket) => ticket.creator === actor.id && !isClosed(ticket) && ticket.held === null)) continue;
    if (humanInTheLoop && waiting >= reviewLimit) continue;
    if (pastLimit(state.idle[actor.id] ?? 0, retryLimit)) continue;
    queue.push({ kind: "idle", ticket: null, actor: actor.id, arrival: null });
  }
  return queue;
}

/** Sentences of what an open ticket waits for (`waitsOf`), read by the person in the board's window. */
export const WAIT_TEXT = {
  dependencies: (ticket, ids) => `${ticket.id} waits for ${list(ids, "and")}.`,
  children: (ticket, ids) => `${ticket.id} waits for the tickets under it: ${list(ids, "and")}.`,
  person: (ticket, column) => `${ticket.id} waits for the person in ${column}.`,
  noTaker: (ticket, column) => `${ticket.id} waits in ${column}: no team takes ${ticket.type} tickets there.`,
  tried: (ticket) => `${REFUSALS.triedTooOften(ticket)} Move it or cancel it.`,
  story: (ticket, ids) => `${ticket.id} is the last of its story: it waits for ${list(ids, "and")}.`,
  question: (ticket, story) => `${ticket.id} waits while ${story.id} is in Feedback, with questions for its creator.`,
};

/** The most ids a sentence of `waitsOf` names; the others are counted. */
const WAIT_IDS = 8;
const numberOf = (id) => Number(String(id).replace(/^\D+/, "")) || 0;
const named = (ids) => (ids.length > WAIT_IDS ? [...ids.slice(0, WAIT_IDS), `${ids.length - WAIT_IDS} more`] : ids);

/**
 * What each open ticket that no team can take now waits for, in the order of its id, as `{ ticket, text }`: the person
 * (a ticket assigned to the human), a story above it that is in Feedback, the tickets it depends on whose work is not
 * in the branch yet (a cancelled or missing one named too), the rest of its story (a ticket that closes it), a
 * decision on a ticket tried too often, the tickets under it that are not finished, or a team to take it (no trigger
 * names it where it is). A ticket a team works on, holds for review, or could take now is left out: it waits for
 * nothing. Every open ticket the queue offers to nobody is said here, so that a board never sits idle with open
 * tickets and says nothing.
 */
export function waitsOf(board, state) {
  const human = humanOf(board);
  const found = [];
  for (const ticket of [...state.tickets].sort((a, b) => numberOf(a.id) - numberOf(b.id))) {
    if (isClosed(ticket)) continue;
    const say = (text) => found.push({ ticket: ticket.id, text });
    const owner = actorOf(board, ticket.assignee);
    if (human && ticket.assignee === human.id) {
      say(WAIT_TEXT.person(ticket, columnName(board, ticket.column)));
      continue;
    }
    const question = questionAbove(state, ticket);
    const unmet = unmetOf(state, ticket);
    const story = storyWaitsOf(state, ticket);
    if (question) say(WAIT_TEXT.question(ticket, question));
    else if (unmet.length) say(WAIT_TEXT.dependencies(ticket, named(unmet)));
    else if (story.length) say(WAIT_TEXT.story(ticket, named(story)));
    else if (pastLimit(ticket.attempts, board.settings.retryLimit)) say(WAIT_TEXT.tried(ticket));
    else if (owner?.kind === "team") continue;
    else if (roleOf(ticket.column) === "in-progress") {
      const open = childrenOf(state, ticket.id).filter((child) => !finished(child)).map((child) => child.id);
      if (open.length) say(WAIT_TEXT.children(ticket, named(open)));
    } else if (!takerOf(board, ticket)) say(WAIT_TEXT.noTaker(ticket, columnName(board, ticket.column)));
  }
  return found;
}
