// The board's tools for agents (web/board-tools.mjs), against the real boards API on a temporary home: what each
// tool offers, what each call does on the board for the run's actor and ticket, and what the model reads back.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, realpath, rename, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, before, test } from "node:test";
import { boardTools, PROJECT_ROOT, TOOL_NAMES, UNCOMMITTED, relativePaths } from "../board-tools.mjs";
import { ABORTS } from "../board-workspaces.mjs";
import { boardsApi } from "../boards-api.mjs";
import { LIMITS, defaultBoard } from "../public/board.js";

const BOARD = "2e0a0b00-0000-4000-8000-000000000002";
let root;
let count = 0;

before(async () => {
  root = await mkdtemp(join(tmpdir(), "littlewhale-board-tools-"));
});
after(async () => {
  await rm(root, { recursive: true, force: true });
});

async function writeState(file, value) {
  await mkdir(dirname(file), { recursive: true });
  await writeFile(`${file}.tmp`, JSON.stringify(value));
  await rename(`${file}.tmp`, file);
}

/** A boards API on a new home holding one development board, its tools, and helpers to drive it. */
async function setUp(fields = {}, dependencies = {}) {
  const home = join(root, `home-${++count}`);
  await mkdir(home, { recursive: true });
  const board = defaultBoard();
  board.actors = board.actors.map((actor) => (actor.kind === "team" ? { ...actor, workflowId: `wf-${actor.id}` } : actor));
  await writeFile(join(home, "boards.json"), JSON.stringify({ boards: [{ ...board, name: "Test board", id: BOARD, ...fields }] }));
  let writing = Promise.resolve();
  let tick = 0;
  const boards = boardsApi({
    home, writeState, readJson: async () => null, json: () => {},
    serialize: (task) => (writing = writing.catch(() => {}).then(task)),
    now: () => new Date(Date.UTC(2026, 11, 13, 12, 0, tick++)).toISOString(),
  });
  const tools = boardTools({ boards, home, ...dependencies });
  /** An action that must be applied. */
  const act = async (action) => {
    const result = await boards.act(BOARD, action);
    assert.equal(result.refusal, undefined, result.refusal);
    return result;
  };
  const ticket = (id) => boards.readTicket(BOARD, id);
  let runs = 0;
  /** A run the board launched for `actor` on `ticket` (null: an idle run); its arrival is the ticket's at its first call. */
  const runOf = (actor, ticketId) => ({ id: `run-${++runs}`, board: { id: BOARD, ticket: ticketId, ...(ticketId ? {} : { arrival: null }), actor, start: "fresh" } });
  /** A call of `tool` with `args`, as the engine hands it over: an interaction of kind tool. */
  const call = async (run, tool, args = {}, session = "session-lead", answering = tools) => {
    if (run.board.arrival === undefined) run.board.arrival = (await ticket(run.board.ticket))?.arrival ?? null;
    return answering.answer(run, "h", { id: "i1", kind: "tool", session, tool, call: "call_1", arguments: args });
  };
  return { boards, tools, act, ticket, runOf, call, home };
}

/** A story the person created, taken by viability. */
async function storyWithViability(s) {
  await s.act({ type: "create", actor: "human", ticketType: "story", title: "Search the notes", description: "Let people search notes.", column: "backlog" });
  await s.act({ type: "take", actor: "viability", ticket: "T-1" });
}

/** A story in Refinement taken by the architect, with one development task the architect made under it. */
async function storyWithTask(s) {
  await storyWithViability(s);
  await s.act({ type: "advance", actor: "viability", ticket: "T-1" });
  await s.act({ type: "take", actor: "architect", ticket: "T-1" });
  await s.act({ type: "create", actor: "architect", working: "T-1", ticketType: "development", title: "Index the notes", description: "Build the index." });
  await s.act({ type: "advance", actor: "architect", ticket: "T-1" });
  await s.act({ type: "take", actor: "developer", ticket: "T-2" });
}

test("the five tools are declared for a linked run only, short, each with the fewest parameters", async () => {
  const s = await setUp();
  assert.deepEqual(await s.tools.declarations({ id: "run-x" }), [], "a run without a board link gets no tool");
  const declared = await s.tools.declarations(s.runOf("developer", "T-1"));
  assert.deepEqual(declared.map((tool) => tool.name), ["board_read", "ticket_create", "ticket_note", "ticket_finish", "ticket_ask"]);
  assert.deepEqual(TOOL_NAMES, declared.map((tool) => tool.name));
  for (const tool of declared) {
    assert.equal(tool.agents, undefined, `${tool.name} goes to the lead, the engine's default`);
    assert.equal(tool.parameters.type, "object");
    assert.ok(tool.description.split(/(?<=\.)\s/).length <= 3, `${tool.name}: at most three sentences`);
    assert.ok(tool.description.length <= 220, `${tool.name}: a short description`);
    for (const name of ["actor", "board"]) assert.equal(tool.parameters.properties[name], undefined, `${tool.name} never takes ${name}`);
  }
  const byName = Object.fromEntries(declared.map((tool) => [tool.name, tool.parameters]));
  assert.deepEqual(Object.keys(byName.board_read.properties), ["ticket", "search"]);
  assert.deepEqual(byName.board_read.required ?? [], []);
  assert.deepEqual(Object.keys(byName.ticket_create.properties), ["type", "title", "description", "dependsOn"]);
  assert.deepEqual(byName.ticket_create.required, ["type", "title", "description"]);
  assert.ok(byName.ticket_create.properties.type.enum.includes("development"));
  assert.deepEqual(Object.keys(byName.ticket_note.properties), ["text", "kind", "on"]);
  assert.deepEqual(byName.ticket_note.required, ["text"]);
  assert.deepEqual(byName.ticket_finish.properties.verdict.enum, ["advance", "reject", "return", "approve", "reopen", "cancel"]);
  assert.deepEqual(byName.ticket_finish.required, ["verdict"]);
  assert.deepEqual(Object.keys(byName.ticket_finish.properties), ["verdict", "note", "on", "also"]);
  assert.equal(byName.ticket_finish.properties.also.maxItems, 20);
  assert.deepEqual(Object.keys(byName.ticket_ask.properties), ["question"]);
});

test("ticket_finish gives each verdict for the run's actor on its own ticket, and tells it to stop", async () => {
  const s = await setUp();
  await storyWithViability(s);
  // advance: viability's story goes on to Refinement.
  const advanced = await s.call(s.runOf("viability", "T-1"), "ticket_finish", { verdict: "advance", note: "Worth it." });
  assert.equal(advanced.isError, false);
  assert.match(advanced.text, /^T-1 is now in Refinement\. Your work on it is over: end your turn with one line\.$/);
  assert.equal((await s.ticket("T-1")).column, "refinement");
  // return: the architect sends the story back to Backlog, unassigned.
  await s.act({ type: "take", actor: "architect", ticket: "T-1" });
  const returned = await s.call(s.runOf("architect", "T-1"), "ticket_finish", { verdict: "return", note: "Look again at the cost." });
  assert.equal(returned.isError, false, returned.text);
  assert.deepEqual([(await s.ticket("T-1")).column, (await s.ticket("T-1")).assignee], ["backlog", null]);
  // reject: viability sends it to its creator, the person, in Feedback.
  await s.act({ type: "take", actor: "viability", ticket: "T-1" });
  const rejected = await s.call(s.runOf("viability", "T-1"), "ticket_finish", { verdict: "reject", note: "The project has it already." });
  assert.equal(rejected.isError, false);
  assert.deepEqual([(await s.ticket("T-1")).column, (await s.ticket("T-1")).assignee], ["feedback", "human"]);
  assert.equal((await s.ticket("T-1")).notes.at(-1).kind, "question");
});

test("ticket_finish: approve, reopen, and cancel are the creator's; each refusal is the rules' sentence", async () => {
  const s = await setUp();
  await storyWithTask(s);
  const developer = s.runOf("developer", "T-2");
  // Refused while the developer works on T-2: what only its creator may do, a return with no column to return to, a
  // reject without a note. Each sentence says what it may do instead.
  assert.match((await s.call(developer, "ticket_finish", { verdict: "approve" })).text, /^Only Architect, who created T-2, may approve it\./);
  assert.match((await s.call(developer, "ticket_finish", { verdict: "cancel" })).text, /^Only Architect, who created T-2, may cancel it\./);
  assert.deepEqual(await s.call(developer, "ticket_finish", { verdict: "return", note: "Not mine." }), { text: "You have no column to send a ticket back to. Ask its creator instead, with your questions and your opinion.", isError: true });
  assert.match((await s.call(developer, "ticket_finish", { verdict: "reject" })).text, /^To send a ticket to its creator, write your questions and your opinion in the note\./);
  // The developer advances its task: it waits In progress for a peer review, which the reviewer approves.
  assert.equal((await s.call(developer, "ticket_finish", { verdict: "advance" })).isError, false);
  await s.act({ type: "take", actor: "reviewer", ticket: "T-3" });
  assert.equal((await s.call(s.runOf("reviewer", "T-3"), "ticket_finish", { verdict: "advance" })).isError, false);
  assert.deepEqual([(await s.ticket("T-2")).column, (await s.ticket("T-2")).assignee], ["resolved", "architect"]);
  // Refused: a reopen needs a note. Then reopen: back to To do.
  const architect = s.runOf("architect", "T-2");
  assert.deepEqual(await s.call(architect, "ticket_finish", { verdict: "reopen" }), { text: "To reopen a ticket, write a note that says why. Call again with the note.", isError: true });
  assert.equal((await s.call(architect, "ticket_finish", { verdict: "reopen", note: "The index misses titles." })).isError, false);
  assert.equal((await s.ticket("T-2")).column, "todo");
  // approve, allowed: a design task resolved and approved by the architect goes to Done (it has a parent).
  await s.act({ type: "create", actor: "architect", working: "T-1", ticketType: "design", title: "Check the search page", description: "Look at it." });
  await s.act({ type: "take", actor: "designer", ticket: "T-4" });
  assert.equal((await s.call(s.runOf("designer", "T-4"), "ticket_finish", { verdict: "advance" })).isError, false);
  const approved = await s.call(s.runOf("architect", "T-4"), "ticket_finish", { verdict: "approve", note: "Good." });
  assert.equal(approved.isError, false, approved.text);
  assert.equal((await s.ticket("T-4")).column, "done");
  // cancel, allowed: by its creator, on its review.
  await s.act({ type: "create", actor: "architect", working: "T-1", ticketType: "design", title: "Check the export page", description: "Look at it." });
  await s.act({ type: "take", actor: "designer", ticket: "T-5" });
  assert.equal((await s.call(s.runOf("designer", "T-5"), "ticket_finish", { verdict: "advance" })).isError, false);
  assert.equal((await s.call(s.runOf("architect", "T-5"), "ticket_finish", { verdict: "cancel", note: "Not needed." })).isError, false);
  assert.equal((await s.ticket("T-5")).column, "cancelled");
});

test("once the run's verdict is given, every tool but board_read is refused and nothing is written", async () => {
  const s = await setUp();
  await storyWithTask(s);
  const run = s.runOf("developer", "T-2");
  assert.equal((await s.call(run, "ticket_finish", { verdict: "advance" })).isError, false);
  const before = [(await s.boards.readState(BOARD)).tickets.length, (await s.ticket("T-2")).notes.length, (await s.ticket("T-1")).notes.length];
  const over = { text: "Your work on T-2 is over. End your turn with one line.", isError: true };
  for (const [tool, args] of [
    ["ticket_create", { type: "issue", title: "Stray", description: "After the verdict." }],
    ["ticket_note", { text: "One more thing." }],
    ["ticket_note", { text: "On the story.", on: "parent" }],
    ["ticket_ask", { question: "Why?" }],
    ["ticket_finish", { verdict: "advance" }],
  ]) assert.deepEqual(await s.call(run, tool, args), over, tool);
  assert.deepEqual([(await s.boards.readState(BOARD)).tickets.length, (await s.ticket("T-2")).notes.length, (await s.ticket("T-1")).notes.length], before);
  assert.equal((await s.call(run, "board_read")).isError, false, "reading is still allowed");
  // A later arrival of the same ticket to the same actor is another run's: this run's work on it stays over.
  await s.act({ type: "take", actor: "reviewer", ticket: "T-3" });
  await s.act({ type: "advance", actor: "reviewer", ticket: "T-3" });
  await s.act({ type: "reopen", actor: "architect", ticket: "T-2", note: "Again." });
  await s.act({ type: "take", actor: "developer", ticket: "T-2" });
  assert.equal((await s.ticket("T-2")).assignee, "developer");
  assert.deepEqual(await s.call(run, "ticket_note", { text: "Still me." }), over);
  assert.equal((await s.call(s.runOf("developer", "T-2"), "ticket_note", { text: "The new run." })).isError, false);
});

test("the actor and the ticket come from the run, never from the arguments", async () => {
  const s = await setUp();
  await storyWithTask(s);
  // The developer names the architect as actor, or another ticket: both refused, and nothing changes.
  for (const args of [{ verdict: "advance", actor: "architect" }, { verdict: "cancel", ticket: "T-1" }]) {
    const refused = await s.call(s.runOf("developer", "T-2"), "ticket_finish", args);
    assert.equal(refused.isError, true);
    assert.match(refused.text, /^ticket_finish takes only verdict, note, on, and also\. It always works on your current ticket, T-2, as Developer\.$/);
  }
  assert.deepEqual([(await s.ticket("T-1")).column, (await s.ticket("T-2")).column], ["in-progress", "in-progress"]);
  assert.match((await s.call(s.runOf("developer", "T-2"), "ticket_note", { text: "x", ticket: "T-1" })).text, /^ticket_note takes only text, kind, and on\./);
  assert.match((await s.call(s.runOf("developer", "T-2"), "ticket_create", { type: "issue", title: "x", description: "y", parent: "T-9" })).text, /^ticket_create takes only type, title, description, and dependsOn\./);
});

test("another story's ticket is not writable: notes go to the current ticket or its parent only", async () => {
  const s = await setUp();
  await storyWithTask(s);
  await s.act({ type: "create", actor: "human", ticketType: "story", title: "Another story", description: "Elsewhere.", column: "backlog" });
  const noted = await s.call(s.runOf("developer", "T-2"), "ticket_note", { text: "The index is in src/index.js." });
  assert.deepEqual(noted, { text: "Note added to T-2.", isError: false });
  const drift = await s.call(s.runOf("developer", "T-2"), "ticket_note", { text: "Titles are indexed too.", kind: "drift", on: "parent" });
  assert.deepEqual(drift, { text: "Note added to T-1.", isError: false });
  assert.deepEqual((await s.ticket("T-1")).notes.map((note) => [note.actor, note.kind, note.text]), [["developer", "drift", "Titles are indexed too."]]);
  // A ticket that is not the actor's to work on takes nothing from it.
  await s.act({ type: "create", actor: "architect", working: "T-1", ticketType: "qa", title: "Test search", description: "End to end." });
  assert.deepEqual(await s.call(s.runOf("security", "T-4"), "ticket_note", { text: "Hello." }), { text: "Your work on T-4 is over. End your turn with one line.", isError: true });
  assert.deepEqual((await s.ticket("T-4")).notes, []);
  // A story has no parent to note on, and nothing else can be named.
  await s.act({ type: "take", actor: "viability", ticket: "T-3" });
  const noParent = await s.call(s.runOf("viability", "T-3"), "ticket_note", { text: "x", on: "parent" });
  assert.deepEqual(noParent, { text: "T-3 has no parent ticket. Leave out on to note on T-3 itself.", isError: true });
  for (const [args, pattern] of [[{ text: "x", on: "T-5" }, /^on is "parent" or left out\.$/], [{ text: "x", kind: "approval" }, /^kind is note or drift\.$/]]) {
    assert.match((await s.call(s.runOf("developer", "T-2"), "ticket_note", args)).text, pattern);
  }
  assert.deepEqual((await s.ticket("T-3")).notes, [], "the other story got nothing from T-2's run");
});

test("ticket_create: the caller's own column, under its story, with dependencies checked by the rules", async () => {
  const s = await setUp();
  await storyWithTask(s);
  const created = await s.call(s.runOf("developer", "T-2"), "ticket_create", { type: "development", title: "Index titles", description: "Titles too." });
  assert.deepEqual(created, { text: "Created T-3 in To do, under T-1.", isError: false });
  const fields = await s.ticket("T-3");
  assert.deepEqual([fields.column, fields.parent, fields.creator, fields.description], ["todo", "T-1", "developer", "Titles too."]);
  // A story as the current ticket is the parent of what is created on it.
  await s.act({ type: "create", actor: "human", ticketType: "story", title: "Second story", description: "More.", column: "backlog" });
  await s.act({ type: "take", actor: "viability", ticket: "T-4" });
  assert.deepEqual(await s.call(s.runOf("viability", "T-4"), "ticket_create", { type: "story", title: "x", description: "y" }), { text: "You may not create tickets.", isError: true });
  await s.act({ type: "advance", actor: "viability", ticket: "T-4" });
  await s.act({ type: "take", actor: "architect", ticket: "T-4" });
  const child = await s.call(s.runOf("architect", "T-4"), "ticket_create", { type: "development", title: "Do it", description: "Steps.", dependsOn: ["T-2"] });
  assert.deepEqual(child, { text: "Created T-5 in To do, under T-4.", isError: false });
  assert.deepEqual((await s.ticket("T-5")).dependsOn, ["T-2"]);
  // The rules' refusals: a dependency on an ancestor, a type the board does not have, a column it may not create in.
  assert.match((await s.call(s.runOf("architect", "T-4"), "ticket_create", { type: "development", title: "x", description: "y", dependsOn: ["T-4"] })).text, /T-4 is an ancestor of T-6/);
  assert.match((await s.call(s.runOf("architect", "T-4"), "ticket_create", { type: "epic", title: "x", description: "y" })).text, /^"epic" is not a ticket type of this board\./);
});

test("oversized and malformed arguments are refused before the rules see them", async () => {
  const s = await setUp();
  await storyWithTask(s);
  const run = s.runOf("developer", "T-2");
  const cases = [
    ["ticket_finish", {}, /^verdict is required\.$/],
    ["ticket_finish", { verdict: "done" }, /^verdict is one of advance, reject, return, approve, reopen, cancel\.$/],
    ["ticket_finish", { verdict: "advance", note: 7 }, /^note must be text\.$/],
    ["ticket_finish", { verdict: "reject", note: "x".repeat(8001) }, /^note has at most 8000 characters; yours has 8001\. Shorten it\.$/],
    ["ticket_create", { type: "issue", title: "t".repeat(201), description: "d" }, /^title has at most 200 characters/],
    ["ticket_create", { type: "issue", title: "t", description: "d".repeat(20001) }, /^description has at most 20000 characters/],
    ["ticket_create", { type: "issue", title: "  ", description: "d" }, /^title is required\.$/],
    ["ticket_create", { type: "issue", title: "t", description: "d", dependsOn: "T-1" }, /^dependsOn is a list of ticket ids, such as \["T-3"\]\.$/],
    ["ticket_create", { type: "issue", title: "t", description: "d", dependsOn: ["../x"] }, /^dependsOn is a list of ticket ids/],
    ["ticket_create", { type: "issue", title: "t", description: "d", dependsOn: Array.from({ length: 33 }, (_, i) => `T-${i + 1}`) }, /^dependsOn lists at most 32 tickets\.$/],
    ["ticket_note", { text: "" }, /^text is required\.$/],
    ["ticket_ask", { question: ["why"] }, /^question must be text\.$/],
    ["board_read", { ticket: "T-1", search: "x" }, /^Give ticket or search, not both\.$/],
    ["board_read", { ticket: "../../etc" }, /^ticket is a ticket id, such as T-3\.$/],
    ["board_read", { search: "s".repeat(201) }, /^search has at most 200 characters/],
    ["board_finish", {}, /^There is no board tool board_finish\./],
  ];
  for (const [tool, args, pattern] of cases) {
    const answer = await s.call(run, tool, args);
    assert.equal(answer.isError, true, `${tool} ${JSON.stringify(args).slice(0, 80)}`);
    assert.match(answer.text, pattern);
  }
  for (const args of [null, [1], "not json", 5]) assert.match((await s.call(run, "ticket_note", args)).text, /^The arguments must be an object/);
  // Arguments given as JSON text are read.
  assert.deepEqual(await s.call(run, "ticket_note", JSON.stringify({ text: "As text." })), { text: "Note added to T-2.", isError: false });
  assert.deepEqual([(await s.ticket("T-2")).column, (await s.ticket("T-2")).notes.length], ["in-progress", 1]);
});

test("ticket_ask saves the caller's context, writes the question, and sends the ticket to its creator", async () => {
  const s = await setUp();
  await storyWithTask(s);
  const run = s.runOf("developer", "T-2");
  const asked = await s.call(run, "ticket_ask", { question: "The notes have no ids. Which field is the key?" }, "session-dev-7");
  assert.deepEqual(asked, { text: "Your question is on T-2, sent to Architect. The answer will come back to you later, in this conversation. End your turn now with one line.", isError: false });
  const ticket = await s.ticket("T-2");
  assert.deepEqual([ticket.column, ticket.assignee], ["feedback", "architect"]);
  assert.deepEqual(ticket.snapshots.developer, { session: "session-dev-7", run: run.id });
  assert.deepEqual(ticket.notes.map((note) => [note.actor, note.kind, note.text]), [
    ["developer", "question", "The notes have no ids. Which field is the key?"],
    ["developer", "question", "A question for Architect, in the note before this one."],
  ]);
  // Asked again, the ticket is no longer the developer's: refused, and nothing more is written.
  const again = await s.call(run, "ticket_ask", { question: "Still there?" }, "session-dev-8");
  assert.deepEqual(again, { text: "Your work on T-2 is over. End your turn with one line.", isError: true });
  const after = await s.ticket("T-2");
  assert.deepEqual([after.notes.length, after.snapshots.developer.session], [2, "session-dev-7"]);
  // Its creator has nobody above it to ask.
  const own = await s.call(s.runOf("architect", "T-2"), "ticket_ask", { question: "Me?" });
  assert.deepEqual(own, { text: "You created T-2 yourself, so there is nobody to ask. Decide, and give your verdict with ticket_finish.", isError: true });
});

test("an idle run creates stories with no parent and reads the board; the tools that need a ticket say there is none", async () => {
  const s = await setUp();
  await storyWithTask(s);
  const run = s.runOf("pm", null);
  const created = await s.call(run, "ticket_create", { type: "story", title: "Export notes", description: "To Markdown." });
  assert.deepEqual(created, { text: "Created T-3 in Backlog.", isError: false });
  const story = await s.ticket("T-3");
  assert.deepEqual([story.parent, story.creator, story.column], [null, "pm", "backlog"]);
  const read = await s.call(run, "board_read");
  assert.equal(read.isError, false);
  assert.match(read.text, /You have no current ticket\./);
  assert.match(read.text, /- T-1 story "Search the notes": In progress, nobody/);
  assert.match(read.text, /- T-3 story "Export notes": Backlog, nobody/);
  for (const [tool, args] of [["ticket_note", { text: "x" }], ["ticket_finish", { verdict: "advance" }], ["ticket_ask", { question: "x" }]]) {
    assert.deepEqual(await s.call(run, tool, args), { text: "You have no current ticket: you were woken with nothing open. Read the board with board_read, and create stories with ticket_create.", isError: true });
  }
});

test("board_read: the board in a few lines, one ticket whole and bounded, closed tickets by words", async () => {
  const s = await setUp();
  await storyWithTask(s);
  await s.act({ type: "note", actor: "architect", ticket: "T-2", note: "Use the existing tokenizer." });
  await s.act({ type: "create", actor: "human", ticketType: "story", title: "Unrelated story", description: "Elsewhere.", column: "backlog" });
  const overview = await s.call(s.runOf("developer", "T-2"), "board_read", {});
  assert.equal(overview.isError, false);
  assert.match(overview.text, /^Columns: Backlog 1, Refinement 0, To do 0, In progress 2, Resolved 0, User review 0, Done 0, Merged 0, Feedback 0, Cancelled 0\.$/m);
  assert.match(overview.text, /^Your ticket: T-2\. Its story, T-1, and the tickets under it:$/m);
  assert.match(overview.text, /^- T-2 development "Index the notes": In progress, Developer$/m);
  assert.doesNotMatch(overview.text, /Unrelated story/);
  // One ticket whole: its fields, dependencies, children, description, and notes.
  const whole = await s.call(s.runOf("developer", "T-2"), "board_read", { ticket: "T-1" });
  assert.match(whole.text, /^T-1 story "Search the notes"$/m);
  assert.match(whole.text, /^Column: In progress\. Creator: the person\. Assignee: nobody\. Parent: none\.$/m);
  assert.match(whole.text, /^- T-2 development "Index the notes": In progress$/m);
  assert.match(whole.text, /Let people search notes\./);
  assert.match((await s.call(s.runOf("developer", "T-2"), "board_read", { ticket: "T-2" })).text, /- Architect, note: Use the existing tokenizer\./);
  assert.deepEqual(await s.call(s.runOf("developer", "T-2"), "board_read", { ticket: "T-99" }), { text: "There is no ticket T-99 on this board.", isError: true });
  // Bounded: a long description and many notes are cut, and the cut is said.
  for (let i = 0; i < 30; i += 1) await s.act({ type: "note", actor: "architect", ticket: "T-2", note: `Note ${i} ${"n".repeat(3000)}` });
  const long = await s.call(s.runOf("developer", "T-2"), "board_read", { ticket: "T-2" });
  assert.ok(long.text.length <= 16000, `${long.text.length} characters`);
  assert.match(long.text, /earlier notes not shown/);
  assert.match(long.text, /Note 29/);
  // Search: closed tickets only, by words.
  await s.act({ type: "create", actor: "human", ticketType: "story", title: "Dark theme", description: "Make it dark.", column: "backlog" });
  await s.act({ type: "cancel", actor: "human", ticket: "T-4", note: "Rejected: the users asked for light only." });
  const found = await s.call(s.runOf("viability", null), "board_read", { search: "dark theme" });
  assert.match(found.text, /^- T-4 story "Dark theme": Cancelled$/m);
  assert.match(found.text, /Rejected: the users asked for light only\./);
  assert.deepEqual(await s.call(s.runOf("viability", null), "board_read", { search: "search notes" }), { text: "No closed ticket holds all of: search notes.", isError: false });
});

test("a board that cannot be read answers a sentence, not a throw", async () => {
  const s = await setUp();
  const gone = { id: "run-9", board: { id: "2e0a0b00-0000-4000-8000-00000000ffff", ticket: "T-1", arrival: 1, actor: "developer", start: "fresh" } };
  assert.deepEqual(await s.tools.declarations(gone), [], "a board that no longer exists offers no tool");
  const answer = await s.call(gone, "board_read");
  assert.equal(answer.isError, true);
  assert.match(answer.text, /^The board of this run no longer exists\./);
});

test("ticket_ask whose ticket cannot be sent after the question is written says so, so the question is not asked twice", async () => {
  const s = await setUp();
  await storyWithTask(s);
  // The person moves the card between the check and the send: the rules refuse the rejection.
  const racing = boardTools({ boards: { ...pick(s.boards), act: async (id, action) => (action.type === "reject" ? { refusal: "T-2 moved." } : s.boards.act(id, action)) } });
  const asked = await s.call(s.runOf("developer", "T-2"), "ticket_ask", { question: "Which field is the key?" }, "session-dev", racing);
  assert.deepEqual(asked, { text: "Your question is written on T-2, but the ticket could not be sent: T-2 moved. Do not ask again: end your turn with one line.", isError: true });
  assert.deepEqual((await s.ticket("T-2")).notes.map((note) => note.kind), ["question"]);
});

/** The handler's read functions, as a plain object. */
const pick = (boards) => Object.fromEntries(["act", "readBoard", "readState", "readTicket", "searchTickets"].map((name) => [name, boards[name]]));

test("board_read is bounded: the story's list, a long description, and the whole answer", async () => {
  const s = await setUp();
  await storyWithViability(s);
  await s.act({ type: "advance", actor: "viability", ticket: "T-1" });
  await s.act({ type: "take", actor: "architect", ticket: "T-1" });
  for (let i = 0; i < 41; i += 1) await s.act({ type: "create", actor: "architect", working: "T-1", ticketType: "development", title: `Task ${i}`, description: i ? "Short." : "d".repeat(5000) });
  // The story and its 41 tickets are 42 lines: 40 shown, and the rest said.
  const overview = (await s.call(s.runOf("architect", "T-1"), "board_read")).text;
  assert.match(overview, /^\(2 more not shown\)$/m);
  assert.equal(overview.split("\n").filter((line) => line.startsWith("- ")).length, 40);
  // A description is cut at 4,000 characters, and the cut is said.
  const long = (await s.call(s.runOf("architect", "T-1"), "board_read", { ticket: "T-2" })).text;
  assert.match(long, /d… \(cut\)$/m);
  assert.ok(long.length < 4500, `${long.length} characters`);
  // A search whose results are longer than 16,000 characters in all is cut to that.
  for (let i = 0; i < 6; i += 1) {
    await s.act({ type: "create", actor: "human", ticketType: "story", title: `Old theme ${i}`, description: "theme ".repeat(100), column: "backlog" });
    for (let n = 0; n < 4; n += 1) await s.act({ type: "note", actor: "human", ticket: `T-${43 + i}`, note: "note ".repeat(120) });
    await s.act({ type: "cancel", actor: "human", ticket: `T-${43 + i}`, note: "Not now. ".repeat(60) });
  }
  const found = (await s.call(s.runOf("viability", null), "board_read", { search: "theme" })).text;
  assert.equal(found.length, 16000);
  assert.ok(found.endsWith("… (cut)"));
});

test("an unexpected failure answers a fixed sentence and is logged, never the raw error", async (t) => {
  const s = await setUp();
  await storyWithTask(s);
  const logged = [];
  t.mock.method(console, "error", (...args) => logged.push(args));
  const failing = boardTools({ boards: { ...pick(s.boards), readState: async () => { throw new Error("EACCES: permission denied, open '/Users/someone/.littlewhale/boards/x/state.json'"); } } });
  const answer = await s.call(s.runOf("developer", "T-2"), "board_read", {}, "session-dev", failing);
  assert.deepEqual(answer, { text: "The board could not be read just now. End your turn with one line.", isError: true });
  assert.equal(logged.length, 1);
  assert.match(String(logged[0].at(-1)?.message), /EACCES/);
});

test("ticket_finish with on: parent passes the story up: the architect answering a question sends the story to its creator", async () => {
  const s = await setUp();
  await storyWithTask(s);
  await s.act({ type: "create", actor: "architect", working: "T-2", ticketType: "development", title: "Rank the notes", description: "Order them." });
  await s.act({ type: "reject", actor: "developer", ticket: "T-2", note: "The notes are not stored as the task says." });
  const architect = s.runOf("architect", "T-2");
  const refused = await s.call(architect, "ticket_finish", { verdict: "cancel", on: "parent" });
  assert.deepEqual([refused.isError, refused.text], [true, "on: parent is only for reject: it sends your story back to its creator."]);
  const answered = await s.call(architect, "ticket_finish", { verdict: "reject", on: "parent", note: "The story cannot be done as approved: notes are not stored." });
  assert.equal(answered.isError, false, answered.text);
  assert.equal(answered.text, "T-1 is now in Feedback. Your work on it is over: end your turn with one line.");
  assert.deepEqual([(await s.ticket("T-1")).column, (await s.ticket("T-1")).assignee], ["feedback", "human"]);
  // Only a ticket's creator cancels it: the tickets under the story stay as they are.
  assert.deepEqual([(await s.ticket("T-2")).column, (await s.ticket("T-3")).column], ["feedback", "todo"]);
  // A developer, whose story it is not, cannot.
  const s2 = await setUp();
  await storyWithTask(s2);
  const developer = await s2.call(s2.runOf("developer", "T-2"), "ticket_finish", { verdict: "reject", on: "parent", note: "No." });
  assert.equal(developer.isError, true);
  assert.match(developer.text, /may ask its creator/);
  assert.equal((await s2.ticket("T-1")).column, "in-progress");
});

test("the person is called the person in every tool answer, never by the name the interface shows", async () => {
  const s = await setUp();
  await storyWithViability(s);
  await s.act({ type: "note", actor: "human", ticket: "T-1", note: "Keep it small." });
  const viability = s.runOf("viability", "T-1");
  // One ticket whole: its creator, and the person's note.
  const whole = (await s.call(viability, "board_read", { ticket: "T-1" })).text;
  assert.match(whole, /^Column: Backlog\. Creator: the person\. Assignee: Viability\. Parent: none\.$/m);
  assert.match(whole, /^- the person, note: Keep it small\.$/m);
  // A question on a ticket the person created goes to the person.
  const asked = await s.call(viability, "ticket_ask", { question: "Is offline search wanted?" }, "session-v");
  assert.deepEqual(asked, { text: "Your question is on T-1, sent to the person. The answer will come back to you later, in this conversation. End your turn now with one line.", isError: false });
  assert.equal((await s.ticket("T-1")).notes.at(-1).text, "A question for the person, in the note before this one.");
  // The board in a few lines: the story now waits for the person.
  const idle = (await s.call(s.runOf("pm", null), "board_read")).text;
  assert.match(idle, /^- T-1 story "Search the notes": Feedback, the person$/m);
  // Closed tickets found by words: the person's notes.
  await s.act({ type: "cancel", actor: "human", ticket: "T-1", note: "Not now." });
  const found = (await s.call(s.runOf("pm", null), "board_read", { search: "search notes" })).text;
  assert.match(found, /^ {2}the person, note: Keep it small\.$/m);
  // "You" as a name: after "Creator:", "to", "for", a dash, a comma, or at the start of a note line.
  for (const text of [whole, asked.text, idle, found]) assert.doesNotMatch(text, /(Creator: |to |for |, |- | {2})You\b/, text);
});

/** A tools instance whose `uncommitted` answers `answer` and records the runs it was asked about. */
async function withUncommitted(answer) {
  const asked = [];
  const s = await setUp({}, { uncommitted: async (run) => (asked.push(run), answer) });
  await storyWithTask(s);
  return { s, asked };
}

test("ticket_finish advance is refused while files are not committed, naming at most ten, the same text every time", async () => {
  const files = ["src/index.js", "src/index.test.js", "notes.txt"];
  const { s, asked } = await withUncommitted({ files, count: 3, halfway: [] });
  const run = s.runOf("developer", "T-2");
  const expected = {
    text: "T-2 is not advanced: 3 files in your work folder are not committed: src/index.js, src/index.test.js, notes.txt. Commit what belongs to T-2, and move what does not out of the work with mv <path> \"$TMPDIR\"/ (git does not list that folder). Then call ticket_finish again.",
    isError: true,
  };
  assert.deepEqual(await s.call(run, "ticket_finish", { verdict: "advance", note: "Done." }), expected);
  assert.deepEqual(await s.call(run, "ticket_finish", { verdict: "advance", note: "Done." }), expected, "the same text the second time");
  assert.equal(asked[0], run, "asked about the run that calls");
  const ticket = await s.ticket("T-2");
  assert.deepEqual([ticket.column, ticket.assignee, ticket.notes.length], ["in-progress", "developer", 0], "nothing changed");
  // One file, and more than ten.
  const one = await withUncommitted({ files: ["a.txt"], count: 1, halfway: [] });
  assert.equal((await one.s.call(one.s.runOf("developer", "T-2"), "ticket_finish", { verdict: "advance" })).text, "T-2 is not advanced: 1 file in your work folder is not committed: a.txt. Commit what belongs to T-2, and move what does not out of the work with mv <path> \"$TMPDIR\"/ (git does not list that folder). Then call ticket_finish again.");
  const many = Array.from({ length: 20 }, (_, n) => `file-${n + 1}.txt`);
  const lots = await withUncommitted({ files: many, count: 25, halfway: [] });
  const text = (await lots.s.call(lots.s.runOf("developer", "T-2"), "ticket_finish", { verdict: "advance" })).text;
  assert.match(text, /^T-2 is not advanced: 25 files in your work folder are not committed: file-1\.txt, (file-\d+\.txt, ){8}file-10\.txt, and 15 more\. Commit/);
  assert.doesNotMatch(text, /file-11/);
});

test("ticket_finish advance: what the work folder check answers oddly still gives a true sentence", async () => {
  const text = async (answer) => {
    const { s } = await withUncommitted(answer);
    return (await s.call(s.runOf("developer", "T-2"), "ticket_finish", { verdict: "advance" })).text;
  };
  // A count with no names: the count alone.
  assert.equal(await text({ files: [], count: 2, halfway: [] }), "T-2 is not advanced: 2 files in your work folder are not committed. Commit what belongs to T-2, and move what does not out of the work with mv <path> \"$TMPDIR\"/ (git does not list that folder). Then call ticket_finish again.");
  // Names with no count: as many as named.
  assert.match(await text({ files: ["a.txt", "b.txt"] }), /^T-2 is not advanced: 2 files in your work folder are not committed: a\.txt, b\.txt\. /);
  // An operation with no known way out, or conflicts alone: only resolve and commit.
  for (const what of ["a conflict", "a stash"]) assert.equal(await text({ files: [], count: 0, halfway: [what] }), `T-2 is not advanced: ${what} is not finished in your work folder. Resolve what is left and commit it. Then call ticket_finish again.`);
  // No answer at all: a clean folder.
  const { s } = await withUncommitted(null);
  const advanced = await s.call(s.runOf("developer", "T-2"), "ticket_finish", { verdict: "advance" });
  assert.equal(advanced.isError, false, advanced.text);
});

test("ticket_finish advance: what is not committed is told one way, fixed, and each abort is the workspaces' own command", async () => {
  assert.equal(UNCOMMITTED, 'move what does not out of the work with mv <path> "$TMPDIR"/ (git does not list that folder)');
  for (const [what, args] of Object.entries(ABORTS)) {
    const { s } = await withUncommitted({ files: [], count: 0, halfway: [what] });
    const answer = await s.call(s.runOf("developer", "T-2"), "ticket_finish", { verdict: "advance" });
    assert.match(answer.text, new RegExp(`abort it with git ${args.join(" ")}\\.`), what);
  }
});

test("ticket_finish advance is refused while a merge is half done, with the two ways out", async () => {
  const { s } = await withUncommitted({ files: ["src/index.js"], count: 1, halfway: ["a merge"] });
  const answer = await s.call(s.runOf("developer", "T-2"), "ticket_finish", { verdict: "advance" });
  assert.deepEqual(answer, { text: "T-2 is not advanced: a merge is not finished in your work folder. Resolve what is left and commit it, or abort it with git merge --abort. Then call ticket_finish again.", isError: true });
  const rebase = await withUncommitted({ files: [], count: 0, halfway: ["a rebase"] });
  assert.match((await rebase.s.call(rebase.s.runOf("developer", "T-2"), "ticket_finish", { verdict: "advance" })).text, /a rebase is not finished in your work folder\. Resolve what is left and commit it, or abort it with git rebase --abort\./);
  assert.equal((await s.ticket("T-2")).column, "in-progress");
});

test("only advance waits for a clean work folder: other verdicts, a clean folder, and a host without the check go on", async () => {
  const dirty = { files: ["x.txt"], count: 1, halfway: ["a merge"] };
  // reject is not refused for uncommitted files.
  const rejecting = await withUncommitted(dirty);
  const rejected = await rejecting.s.call(rejecting.s.runOf("developer", "T-2"), "ticket_finish", { verdict: "reject", note: "The notes are not stored." });
  assert.equal(rejected.isError, false, rejected.text);
  // A clean folder advances.
  const clean = await withUncommitted({ files: [], count: 0, halfway: [] });
  const advanced = await clean.s.call(clean.s.runOf("developer", "T-2"), "ticket_finish", { verdict: "advance" });
  assert.equal(advanced.isError, false, advanced.text);
  // Without the dependency nothing is checked (the earlier tests advance this way).
  const plain = await setUp();
  await storyWithTask(plain);
  assert.equal((await plain.call(plain.runOf("developer", "T-2"), "ticket_finish", { verdict: "advance" })).isError, false);
});

test("the rules come before the work folder: an advance its owner may not give is the rules' sentence, and the folder is not asked", async () => {
  const { s, asked } = await withUncommitted({ files: ["x.txt"], count: 1, halfway: [] });
  await s.act({ type: "reject", actor: "developer", ticket: "T-2", note: "Which units?" });
  // T-2 is the architect's, in Feedback, where nothing takes a development ticket on.
  const answer = await s.call(s.runOf("architect", "T-2"), "ticket_finish", { verdict: "advance" });
  assert.equal(answer.isError, true);
  assert.match(answer.text, /^T-2 cannot be advanced from where it is/);
  assert.doesNotMatch(answer.text, /not committed/);
  assert.deepEqual(asked, []);
});

test("no verdict but advance asks about the work folder: reject, return, reopen, approve, and cancel go on with a dirty one", async () => {
  const { s, asked } = await withUncommitted({ files: ["x.txt"], count: 1, halfway: ["a merge"] });
  const finish = async (actor, id, args) => {
    const answer = await s.call(s.runOf(actor, id), "ticket_finish", args);
    assert.equal(answer.isError, false, `${actor} ${args.verdict}: ${answer.text}`);
  };
  await finish("developer", "T-2", { verdict: "reject", note: "Which units?" });
  await finish("architect", "T-2", { verdict: "reopen", note: "Metres." });
  // approve: T-2 advanced again outside the tools, peer-reviewed, and back to the architect in Resolved.
  await s.act({ type: "take", actor: "developer", ticket: "T-2" });
  await s.act({ type: "advance", actor: "developer", ticket: "T-2" });
  const review = (await s.boards.readState(BOARD)).tickets.find((item) => item.parent === "T-2" && item.column !== "cancelled" && item.type === "review");
  await s.act({ type: "take", actor: "reviewer", ticket: review.id });
  await s.act({ type: "advance", actor: "reviewer", ticket: review.id });
  await finish("architect", "T-2", { verdict: "approve" });
  // cancel: a docs task the architect created, resolved.
  const docs = (await s.act({ type: "create", actor: "architect", working: "T-1", ticketType: "docs", title: "Document search", description: "Write it up." })).events.find((event) => event.type === "created").ticket;
  await s.act({ type: "take", actor: "writer", ticket: docs });
  await s.act({ type: "advance", actor: "writer", ticket: docs });
  await finish("architect", docs, { verdict: "cancel", note: "Not needed." });
  // return: a new story the architect sends back to Backlog.
  const story = (await s.act({ type: "create", actor: "human", ticketType: "story", title: "Export", description: "Export notes.", column: "backlog" })).events.find((event) => event.type === "created").ticket;
  await s.act({ type: "take", actor: "viability", ticket: story });
  await s.act({ type: "advance", actor: "viability", ticket: story });
  await s.act({ type: "take", actor: "architect", ticket: story });
  await finish("architect", story, { verdict: "return", note: "Look again at the cost." });
  assert.deepEqual(asked, [], "the work folder is asked about for advance only");
});

test("an empty also is no also: every verdict goes on as without it", async () => {
  const s = await setUp();
  await storyWithTask(s);
  const rejected = await s.call(s.runOf("developer", "T-2"), "ticket_finish", { verdict: "reject", note: "Which units?", also: [] });
  assert.deepEqual(rejected, { text: "T-2 is now in Feedback. Your work on it is over: end your turn with one line.", isError: false });
  await s.act({ type: "reopen", actor: "architect", ticket: "T-2", note: "Metres." });
  await s.act({ type: "take", actor: "developer", ticket: "T-2" });
  const advanced = await s.call(s.runOf("developer", "T-2"), "ticket_finish", { verdict: "advance", also: [] });
  assert.equal(advanced.isError, false, advanced.text);
  assert.equal((await s.ticket("T-2")).column, "in-progress");
});

/**
 * A story under the architect with tasks it created (T-2, the developer's, sent back with a question; T-3, T-4, T-5
 * in To do), and T-6, a task the developer created.
 */
async function questionWithSiblings() {
  const s = await setUp();
  await storyWithTask(s);
  for (const title of ["Test search", "Test ranking", "Test export"]) await s.act({ type: "create", actor: "architect", working: "T-1", ticketType: "qa", title, description: "End to end." });
  await s.act({ type: "create", actor: "developer", working: "T-2", ticketType: "development", title: "Index titles", description: "Titles too." });
  await s.act({ type: "reject", actor: "developer", ticket: "T-2", note: "The notes have no store." });
  return s;
}

test("ticket_finish cancel with also cancels the other tickets, each by the rules, and says ticket by ticket what happened", async () => {
  const s = await questionWithSiblings();
  await s.act({ type: "cancel", actor: "architect", ticket: "T-5", note: "Earlier." });
  const architect = s.runOf("architect", "T-2");
  const answer = await s.call(architect, "ticket_finish", { verdict: "cancel", note: "No store, so no search.", also: ["T-3", "T-4", "T-5", "T-6", "T-99", "T-2", "T-3"] });
  assert.equal(answer.isError, false, answer.text);
  assert.equal(answer.text, [
    "T-2 is now in Cancelled.",
    "The other tickets you named:",
    "- T-3: cancelled.",
    "- T-4: cancelled.",
    "- T-5: cancelled already.",
    "- T-6: not cancelled. You did not create it.",
    "- T-99: not cancelled. There is no such ticket on this board.",
    "Not every ticket you named is cancelled: those marked not cancelled stay as they are.",
    "Your work on it is over: end your turn with one line.",
  ].join("\n"));
  const columns = await Promise.all(["T-2", "T-3", "T-4", "T-5", "T-6"].map(async (id) => (await s.ticket(id)).column));
  assert.deepEqual(columns, ["cancelled", "cancelled", "cancelled", "cancelled", "todo"]);
  // Each cancelled by its own action, with the same note.
  for (const id of ["T-3", "T-4"]) assert.deepEqual((await s.ticket(id)).notes.map((note) => [note.actor, note.text]).at(-1), ["architect", "No store, so no search."]);
  // Nothing in the answer tells a model whose work is over to go on, or names an actor by its id.
  assert.doesNotMatch(answer.text, /go on|Read the board|developer|human/);
});

test("ticket_finish cancel with also: a closed ticket is said closed, one fallen with another cancelled already, and one the board cannot write is said so, the others still reported", async (t) => {
  const s = await questionWithSiblings();
  // T-7, a design task the architect created and approved: Done. (Documentation would wait for the rest of its story.)
  await s.act({ type: "create", actor: "architect", working: "T-1", ticketType: "design", title: "Check the look", description: "Look at it." });
  await s.act({ type: "take", actor: "designer", ticket: "T-7" });
  await s.act({ type: "advance", actor: "designer", ticket: "T-7" });
  await s.act({ type: "approve", actor: "architect", ticket: "T-7" });
  assert.equal((await s.ticket("T-7")).column, "done");
  // T-8, a task the architect created under T-3: it falls with T-3.
  await s.act({ type: "create", actor: "architect", parent: "T-3", ticketType: "qa", title: "Test search offline", description: "Offline too." });
  assert.equal((await s.ticket("T-8")).parent, "T-3");
  const logged = [];
  t.mock.method(console, "error", (...args) => logged.push(args));
  const boards = pick(s.boards);
  const failing = boardTools({ boards: { ...boards, act: async (id, action) => (action.type === "cancel" && action.ticket === "T-4" ? Promise.reject(new Error("EIO: write failed")) : boards.act(id, action)) } });
  const answer = await s.call(s.runOf("architect", "T-2"), "ticket_finish", { verdict: "cancel", note: "No store.", also: ["T-4", "T-7", "T-3", "T-8"] }, "session-lead", failing);
  assert.equal(answer.isError, false, answer.text);
  assert.equal(answer.text, [
    "T-2 is now in Cancelled.",
    "The other tickets you named:",
    "- T-4: not cancelled. The board could not be written just now.",
    "- T-7: not cancelled. It is closed already, in Done.",
    "- T-3: cancelled.",
    "- T-8: cancelled already.",
    "Not every ticket you named is cancelled: those marked not cancelled stay as they are.",
    "Your work on it is over: end your turn with one line.",
  ].join("\n"));
  assert.equal(logged.length, 1);
  assert.deepEqual([(await s.ticket("T-3")).column, (await s.ticket("T-4")).column], ["cancelled", "todo"]);
});

test("ticket_finish with also: all cancelled is said plainly; also outside cancel, or malformed, is refused before anything changes", async () => {
  const s = await questionWithSiblings();
  const architect = s.runOf("architect", "T-2");
  for (const [args, text] of [
    [{ verdict: "reopen", note: "Use files.", also: ["T-3"] }, "also is only for cancel: it names other tickets you created that are cancelled with this one."],
    [{ verdict: "cancel", also: "T-3" }, 'also is a list of ticket ids, such as ["T-3"].'],
    [{ verdict: "cancel", also: ["../x"] }, 'also is a list of ticket ids, such as ["T-3"].'],
    [{ verdict: "cancel", also: Array.from({ length: 21 }, (_, n) => `T-${n + 3}`) }, "also lists at most 20 tickets."],
  ]) assert.deepEqual(await s.call(architect, "ticket_finish", args), { text, isError: true });
  assert.deepEqual(await Promise.all(["T-2", "T-3"].map(async (id) => (await s.ticket(id)).column)), ["feedback", "todo"]);
  const answer = await s.call(architect, "ticket_finish", { verdict: "cancel", note: "Not needed.", also: ["T-3", "T-4"] });
  assert.equal(answer.text, "T-2 is now in Cancelled.\nThe other tickets you named:\n- T-3: cancelled.\n- T-4: cancelled.\nYour work on it is over: end your turn with one line.");
  // A cancel the rules refuse cancels none of the others.
  const t = await questionWithSiblings();
  const refused = await t.call(t.runOf("developer", "T-2"), "ticket_finish", { verdict: "cancel", also: ["T-3"] });
  assert.equal(refused.isError, true);
  assert.equal((await t.ticket("T-3")).column, "todo");
});

/** A story whose development task T-2 is merged into it, and its QA task T-3 taken by QA. */
async function qaAtWork(s) {
  await storyWithViability(s);
  await s.act({ type: "advance", actor: "viability", ticket: "T-1" });
  await s.act({ type: "take", actor: "architect", ticket: "T-1" });
  await s.act({ type: "create", actor: "architect", working: "T-1", ticketType: "development", title: "Index the notes", description: "Build the index." });
  await s.act({ type: "create", actor: "architect", working: "T-1", ticketType: "qa", title: "Search end to end", description: "Search as a person.", dependsOn: ["T-2"] });
  await s.act({ type: "advance", actor: "architect", ticket: "T-1" });
  await s.act({ type: "move", actor: "human", ticket: "T-2", column: "done" });
  await s.act({ type: "take", actor: "qa", ticket: "T-3" });
}

test("ticket_create of an issue while at work says the ticket now waits for it and stays with the team; more issues, a note, and the verdict go on", async () => {
  const s = await setUp();
  await qaAtWork(s);
  const run = s.runOf("qa", "T-3");
  const filed = await s.call(run, "ticket_create", { type: "issue", title: "Search misses accents", description: "What happens: no result for café." });
  assert.deepEqual(filed, { text: "Created T-4 in To do, under T-1. Your ticket T-3 now waits for T-4, and stays with you: go on (file any other fault as its own issue, write your note), and end with ticket_finish as always.", isError: false });
  assert.deepEqual([(await s.ticket("T-3")).column, (await s.ticket("T-3")).assignee], ["in-progress", "qa"]);
  assert.equal((await s.call(run, "ticket_create", { type: "issue", title: "Search misses umlauts", description: "No result for Müller." })).isError, false);
  assert.deepEqual(await s.call(run, "ticket_note", { text: "Checked five things; two failed, filed as T-4 and T-5." }), { text: "Note added to T-3.", isError: false });
  const finished = await s.call(run, "ticket_finish", { verdict: "advance", note: "Three of five pass." });
  assert.deepEqual(finished, { text: "T-3 is now in To do: it waits for T-4 and T-5, which are not in the branch yet. Your work on it is over for now: it comes back to you when they are. End your turn with one line.", isError: false });
  const ticket = await s.ticket("T-3");
  assert.deepEqual([ticket.column, ticket.assignee, ticket.dependsOn], ["todo", null, ["T-2", "T-4", "T-5"]]);
  assert.deepEqual(ticket.notes.map((note) => [note.actor, note.kind]), [["qa", "note"], ["qa", "note"], ["system", "system"]]);
  // Its work on it is over now, as any verdict ends it.
  assert.deepEqual(await s.call(run, "ticket_note", { text: "More." }), { text: "Your work on T-3 is over. End your turn with one line.", isError: true });
});

test("ticket_finish advance with one open issue says it in the singular", async () => {
  const s = await setUp();
  await qaAtWork(s);
  const run = s.runOf("qa", "T-3");
  await s.call(run, "ticket_create", { type: "issue", title: "Search misses accents", description: "No result for café." });
  assert.equal((await s.call(run, "ticket_finish", { verdict: "advance" })).text, "T-3 is now in To do: it waits for T-4, which is not in the branch yet. Your work on it is over for now: it comes back to you when it is. End your turn with one line.");
});

test("ticket_create: a dependency on the id the new ticket would get, or on the ticket the issue is filed from, is refused with what is wrong", async () => {
  const s = await setUp();
  await qaAtWork(s);
  const run = s.runOf("qa", "T-3");
  assert.deepEqual(await s.call(run, "ticket_create", { type: "issue", title: "A fault", description: "x", dependsOn: ["T-4"] }), { text: "There is no ticket T-4 on this board, so it cannot be a dependency. Name only tickets that exist, or none.", isError: true });
  assert.match((await s.call(run, "ticket_create", { type: "issue", title: "A fault", description: "x", dependsOn: ["T-3"] })).text, /^T-3 is the ticket you work on: it will wait for the issue you file, so the issue cannot depend on it\./);
  assert.equal((await s.ticket("T-4")), null, "nothing was created");
});

test("relativePaths: a path under the directory or a work folder becomes the path from the project's root, wherever it stands in the text", () => {
  const roots = { directories: ["/Users/ada/my project", "/private/var/ada/my project"], workRoots: ["/home/lw/boards/b1/work", "/private/home/lw/boards/b1/work"] };
  const cases = [
    ["Where: /Users/ada/my project/index.html", "Where: index.html"],
    ['Open "/Users/ada/my project/js/main.js".', 'Open "js/main.js".'],
    ["Open `/Users/ada/my project/js/main.js`, then run it.", "Open `js/main.js`, then run it."],
    ["See /Users/ada/my\\ project/css/a\\ b.css; and more", "See css/a\\ b.css; and more"],
    ["Open file:///Users/ada/my%20project/index.html in a browser.", "Open index.html in a browser."],
    ["Open file:///Users/ada/my project/index.html.", "Open index.html."],
    ["Run it in /Users/ada/my project.", "Run it in the project's root."],
    ["Run it in /Users/ada/my project/ now", "Run it in the project's root now"],
    ["(/Users/ada/my project)", "(the project's root)"],
    ["The worktree /home/lw/boards/b1/work/T-12/index.html fails", "The worktree index.html fails"],
    ["In /home/lw/boards/b1/work/T-12: nothing", "In the project's root: nothing"],
    ["Real: /private/var/ada/my project/index.html and /private/home/lw/boards/b1/work/T-3/a.js", "Real: index.html and a.js"],
    ["Elsewhere: /Users/ada/my project-old/index.html and /Users/ada/my projects/x and /tmp/Users/ada/my project/x", "Elsewhere: /Users/ada/my project-old/index.html and /Users/ada/my projects/x and /tmp/Users/ada/my project/x"],
    ["The board's work: /home/lw/boards/b1/work and /home/lw/boards/b2/work/T-1/a.js", "The board's work: /home/lw/boards/b1/work and /home/lw/boards/b2/work/T-1/a.js"],
    ["Twice: /Users/ada/my project/a.js, /Users/ada/my project/b.js!", "Twice: a.js, b.js!"],
    ["Nothing to change here.", "Nothing to change here."],
  ];
  for (const [given, expected] of cases) assert.equal(relativePaths(given, roots), expected, given);
  assert.equal(PROJECT_ROOT, "the project's root");
  assert.equal(relativePaths("/Users/ada/my project/x", { directories: [], workRoots: [] }), "/Users/ada/my project/x");
  assert.equal(relativePaths("/a/x", { directories: ["/"], workRoots: [] }), "/a/x", "a root that is the file system's is never taken");
});

test("what a team writes on the board through the tools is kept with its paths made relative to the project's root, through links too", async () => {
  const s0 = await mkdtemp(join(root, "dir-"));
  const directory = join(await realpath(s0), "project");
  await mkdir(directory);
  const link = join(await realpath(s0), "link");
  await symlink(directory, link);
  const s = await setUp({ source: { folder: link, base: "", setup: "" } });
  const work = join(s.home, "boards", BOARD, "work");
  await mkdir(join(work, "T-3"), { recursive: true });
  await qaAtWork(s);
  const run = s.runOf("qa", "T-3");
  // The title stays without a path: the temporary folder's path can be long enough to pass a title's limit (the
  // next test makes a title's path relative, on a short folder).
  await s.call(run, "ticket_create", { type: "issue", title: "Fault on the home page", description: `Fault in ${link}/index.html. How to see it: open file://${directory}/index.html, then ${join(work, "T-3", "js", "main.js")}.` });
  await s.call(run, "ticket_note", { text: `Checked in ${join(work, "T-3")} and ${directory}/css/site.css.` });
  await s.call(run, "ticket_note", { text: `Also ${directory}/a.js`, on: "parent" });
  await s.call(run, "ticket_finish", { verdict: "advance", note: `Ran ${link}/test.mjs` });
  const issue = await s.ticket("T-4");
  assert.equal(issue.title, "Fault on the home page");
  assert.equal(issue.description, "Fault in index.html. How to see it: open index.html, then js/main.js.");
  const notes = (await s.ticket("T-3")).notes.filter((note) => note.actor === "qa").map((note) => note.text);
  assert.deepEqual(notes, ["Checked in the project's root and css/site.css.", "Ran test.mjs"]);
  assert.equal((await s.ticket("T-1")).notes.at(-1).text, "Also a.js");
  // A question too.
  const s2 = await setUp({ source: { folder: directory, base: "", setup: "" } });
  await storyWithTask(s2);
  await s2.call(s2.runOf("developer", "T-2"), "ticket_ask", { question: `Is ${directory}/notes.json the store?` });
  assert.equal((await s2.ticket("T-2")).notes[0].text, "Is notes.json the store?");
});

test("a text whose paths made relative would pass its limit is kept as the team wrote it, never refused or dropped for it", async () => {
  const s = await setUp({ source: { folder: "/srv/a", base: "", setup: "" } });
  await qaAtWork(s);
  const run = s.runOf("qa", "T-3");
  const at = (limit) => `${"x".repeat(limit - " /srv/a".length)} /srv/a`;
  await s.call(run, "ticket_create", { type: "issue", title: at(LIMITS.title), description: at(LIMITS.description) });
  await s.call(run, "ticket_note", { text: at(LIMITS.note) });
  // Within the limit, the path is made relative as always.
  await s.call(run, "ticket_note", { text: "Ran /srv/a/test.mjs", on: "parent" });
  await s.call(run, "ticket_create", { type: "issue", title: "Fault in /srv/a/index.html", description: "Open /srv/a/index.html." });
  await s.call(run, "ticket_finish", { verdict: "advance", note: at(LIMITS.note) });
  const issue = await s.ticket("T-4");
  assert.equal(issue.title, at(LIMITS.title));
  assert.equal(issue.description, at(LIMITS.description));
  assert.deepEqual((await s.ticket("T-3")).notes.filter((note) => note.actor === "qa").map((note) => note.text), [at(LIMITS.note), at(LIMITS.note)]);
  assert.equal((await s.ticket("T-1")).notes.at(-1).text, "Ran test.mjs");
  assert.deepEqual([(await s.ticket("T-5")).title, (await s.ticket("T-5")).description], ["Fault in index.html", "Open index.html."]);
});
