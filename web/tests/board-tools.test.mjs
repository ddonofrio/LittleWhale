// The board's tools for agents (web/board-tools.mjs), against the real boards API on a temporary home: what each
// tool offers, what each call does on the board for the run's actor and ticket, and what the model reads back.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, before, test } from "node:test";
import { boardTools, TOOL_NAMES } from "../board-tools.mjs";
import { boardsApi } from "../boards-api.mjs";
import { defaultBoard } from "../public/board.js";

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
async function setUp(fields = {}) {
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
  const tools = boardTools({ boards });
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
  return { boards, tools, act, ticket, runOf, call };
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
  assert.equal((await s.ticket("T-1")).notes.at(-1).kind, "rejection");
});

test("ticket_finish: approve, reopen, and cancel are the creator's; each refusal is the rules' sentence", async () => {
  const s = await setUp();
  await storyWithTask(s);
  const developer = s.runOf("developer", "T-2");
  // Refused while the developer works on T-2: what only its creator may do, a return with no column to return to, a
  // reject without a note. Each sentence says what it may do instead.
  assert.match((await s.call(developer, "ticket_finish", { verdict: "approve" })).text, /^Only architect, who created T-2, may approve it\./);
  assert.match((await s.call(developer, "ticket_finish", { verdict: "cancel" })).text, /^Only architect, who created T-2, may cancel it\./);
  assert.deepEqual(await s.call(developer, "ticket_finish", { verdict: "return", note: "Not mine." }), { text: "You have no column to send a ticket back to. Reject it with a note instead.", isError: true });
  assert.match((await s.call(developer, "ticket_finish", { verdict: "reject" })).text, /^To reject a ticket, write a note/);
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
  // approve, allowed: a docs task resolved and approved by the architect goes to Done (it has a parent).
  await s.act({ type: "create", actor: "architect", working: "T-1", ticketType: "docs", title: "Document search", description: "Write it up." });
  await s.act({ type: "take", actor: "writer", ticket: "T-4" });
  assert.equal((await s.call(s.runOf("writer", "T-4"), "ticket_finish", { verdict: "advance" })).isError, false);
  const approved = await s.call(s.runOf("architect", "T-4"), "ticket_finish", { verdict: "approve", note: "Good." });
  assert.equal(approved.isError, false, approved.text);
  assert.equal((await s.ticket("T-4")).column, "done");
  // cancel, allowed: by its creator, on its review.
  await s.act({ type: "create", actor: "architect", working: "T-1", ticketType: "docs", title: "Document export", description: "Write it up." });
  await s.act({ type: "take", actor: "writer", ticket: "T-5" });
  assert.equal((await s.call(s.runOf("writer", "T-5"), "ticket_finish", { verdict: "advance" })).isError, false);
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
    assert.match(refused.text, /^ticket_finish takes only verdict, note, and on\. It always works on your current ticket, T-2, as Developer\.$/);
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
    ["developer", "rejection", "A question for Architect, in the note before this one."],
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
  assert.match(whole.text, /^Column: In progress\. Creator: You\. Assignee: nobody\. Parent: none\.$/m);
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
  assert.equal(answered.text, "T-1 is now in Feedback, and its open tickets are cancelled. Your work on it is over: end your turn with one line.");
  assert.deepEqual([(await s.ticket("T-1")).column, (await s.ticket("T-1")).assignee], ["feedback", "human"]);
  assert.deepEqual([(await s.ticket("T-2")).column, (await s.ticket("T-3")).column], ["cancelled", "cancelled"]);
  // A developer, whose story it is not, cannot.
  const s2 = await setUp();
  await storyWithTask(s2);
  const developer = await s2.call(s2.runOf("developer", "T-2"), "ticket_finish", { verdict: "reject", on: "parent", note: "No." });
  assert.equal(developer.isError, true);
  assert.match(developer.text, /may reject it/);
  assert.equal((await s2.ticket("T-1")).column, "in-progress");
});
