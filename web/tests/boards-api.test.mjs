// Boards' storage and the one authority for their changes (web/boards-api.mjs), on a temporary home folder, and its
// routes for predefined boards, served by the handler alone with a stand-in for the predefined boards.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, before, beforeEach, test } from "node:test";
import { boardsApi } from "../boards-api.mjs";
import { TYPES, defaultBoard } from "../public/board.js";

let root;
let home;
let count = 0;

before(async () => {
  root = await mkdtemp(join(tmpdir(), "littlewhale-boards-"));
});
after(async () => {
  await rm(root, { recursive: true, force: true });
});
beforeEach(async () => {
  home = join(root, `home-${++count}`);
  await mkdir(home, { recursive: true });
});

/** A development board whose teams each run a workflow, so it is well formed. */
function definition(fields = {}) {
  const board = defaultBoard();
  board.name = "Test board";
  board.actors = board.actors.map((actor) => (actor.kind === "team" ? { ...actor, workflowId: `wf-${actor.id}` } : actor));
  return { ...board, ...fields };
}
const PREDEFINED_ID = "1e0a0b00-0000-4000-8000-000000000001";
const predefined = () => ({ ...definition({ name: "Predefined board" }), id: PREDEFINED_ID, folder: ["LittleWhale"] });

async function writeState(file, value) {
  await mkdir(dirname(file), { recursive: true });
  const temporary = `${file}.${process.pid}.tmp`;
  await writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`);
  await rename(temporary, file);
}

function serializer() {
  let writing = Promise.resolve();
  return (task) => (writing = writing.catch(() => {}).then(task));
}

async function readJson(req, limit = 16 * 1024) {
  if (!req.headers["content-type"]?.startsWith("application/json")) return null;
  let body = "";
  for await (const chunk of req) {
    body += chunk;
    if (body.length > limit) return null;
  }
  try {
    return JSON.parse(body);
  } catch {
    return null;
  }
}

function json(res, status, value) {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(value));
}

/** The API on `home`, with the given predefined boards and any dependency replaced. */
function make(deps = {}) {
  let tick = 0;
  return boardsApi({
    home, readJson, json, writeState, serialize: serializer(),
    readPredefined: async () => [predefined()],
    now: () => new Date(Date.UTC(2026, 11, 13, 12, 0, tick++)).toISOString(),
    ...deps,
  });
}

/** A user's board saved straight into boards.json, as the API saves one. */
async function saveBoard(fields = {}) {
  const board = { ...definition(fields), id: fields.id ?? "2e0a0b00-0000-4000-8000-000000000002" };
  await writeFile(join(home, "boards.json"), JSON.stringify({ boards: [board] }));
  return board.id;
}

const story = (title, description = "") => ({ type: "create", actor: "human", ticketType: "story", title, description, column: "backlog" });
const lines = async (file) => (await readFile(file, "utf8")).split("\n").filter(Boolean).map((line) => JSON.parse(line));

test("an act writes the state whole, then the ticket's text and the events", async () => {
  const api = make();
  const id = await saveBoard();
  const result = await api.act(id, story("First story", "What it is about."));
  assert.equal(result.refusal, undefined);
  assert.equal(result.state.tickets[0].id, "T-1");
  assert.ok(result.events.some((event) => event.type === "created"));

  const folder = join(home, "boards", id);
  const state = JSON.parse(await readFile(join(folder, "state.json"), "utf8"));
  assert.equal(state.tickets.length, 1);
  assert.equal(state.counters.ticket, 1);
  assert.equal(state.seq, 1);
  const text = JSON.parse(await readFile(join(folder, "tickets", "T-1.json"), "utf8"));
  assert.equal(text.description, "What it is about.");
  assert.deepEqual(text.notes, []);
  const events = await lines(join(folder, "events.jsonl"));
  assert.ok(events.every((event) => event.seq === 1));
  assert.ok(events.some((event) => event.type === "created" && event.ticket === "T-1"));

  // A note, as the person adds one, goes to the ticket's text, and its revision is required by the routes, not here.
  const noted = await api.act(id, { type: "note", actor: "human", ticket: "T-1", note: "Remember the edge case." });
  assert.equal(noted.state.tickets[0].revision, 2);
  const ticket = await api.readTicket(id, "T-1");
  assert.equal(ticket.title, "First story");
  assert.equal(ticket.description, "What it is about.");
  assert.deepEqual(ticket.notes.map((note) => [note.actor, note.kind, note.text]), [["human", "note", "Remember the edge case."]]);
  assert.equal((await api.readState(id)).seq, 2);
  assert.equal((await api.readState(id)).owed, undefined);
});

test("a refusal changes nothing and says why", async () => {
  const api = make();
  const id = await saveBoard();
  const refused = await api.act(id, { type: "advance", actor: "human", ticket: "T-9" });
  assert.match(refused.refusal, /no ticket T-9/);
  await assert.rejects(stat(join(home, "boards", id, "state.json")), { code: "ENOENT" });
  assert.match((await api.act("2e0a0b00-0000-4000-8000-00000000ffff", story("x"))).refusal, /no board/i);
});

test("a crash between the state write and the texts leaves the state right and the texts repaired once", async () => {
  const id = await saveBoard();
  await make().act(id, story("One", "First description."));
  // The next write of a ticket's text fails, as if the server stopped right after the state was written.
  let fail = true;
  const crashing = make({
    writeState: async (file, value) => {
      if (fail && file.includes(`${join("boards", id, "tickets")}`)) throw new Error("crash");
      return writeState(file, value);
    },
  });
  await assert.rejects(crashing.act(id, { type: "note", actor: "human", ticket: "T-1", note: "Lost in the crash?" }), /crash/);
  fail = false;

  const state = JSON.parse(await readFile(join(home, "boards", id, "state.json"), "utf8"));
  assert.equal(state.seq, 2, "the transition happened");
  assert.equal(state.tickets[0].revision, 2);
  const text = JSON.parse(await readFile(join(home, "boards", id, "tickets", "T-1.json"), "utf8"));
  assert.equal(text.notes.length, 0, "the note is not written yet");

  // After a restart, readers see the note already, and the next change writes it, once.
  const restarted = make();
  assert.deepEqual((await restarted.readTicket(id, "T-1")).notes.map((note) => note.text), ["Lost in the crash?"]);
  await restarted.act(id, story("Two"));
  await restarted.act(id, { type: "note", actor: "human", ticket: "T-1", note: "After." });
  const repaired = JSON.parse(await readFile(join(home, "boards", id, "tickets", "T-1.json"), "utf8"));
  assert.deepEqual(repaired.notes.map((note) => note.text), ["Lost in the crash?", "After."]);
  const events = await lines(join(home, "boards", id, "events.jsonl"));
  assert.deepEqual([...new Set(events.map((event) => event.seq))], [1, 2, 3, 4]);
  assert.equal(events.filter((event) => event.type === "note" && event.note.text === "Lost in the crash?").length, 1);
});

test("a crash after some texts were written repairs the rest without writing any twice", async () => {
  const id = await saveBoard();
  const api = make();
  await api.act(id, { type: "create", actor: "human", ticketType: "development", title: "Build it", column: "todo" });
  await api.act(id, { type: "take", actor: "developer", ticket: "T-1" });
  // Advancing with a note writes two texts in one transition: the note on T-1, and the peer review T-2 it creates.
  let writes = 0;
  const crashing = make({
    writeState: async (file, value) => {
      if (file.includes(join("boards", id, "tickets")) && ++writes === 2) throw new Error("crash");
      return writeState(file, value);
    },
  });
  await assert.rejects(crashing.act(id, { type: "advance", actor: "developer", ticket: "T-1", note: "Built." }), /crash/);
  const folder = join(home, "boards", id, "tickets");
  assert.deepEqual(JSON.parse(await readFile(join(folder, "T-1.json"), "utf8")).notes.map((note) => note.text), ["Built."]);
  await assert.rejects(stat(join(folder, "T-2.json")), { code: "ENOENT" });

  const restarted = make();
  assert.equal((await restarted.readTicket(id, "T-2")).type, "review");
  await restarted.act(id, { type: "note", actor: "human", ticket: "T-1", note: "Later." });
  assert.deepEqual((await restarted.readTicket(id, "T-1")).notes.map((note) => note.text), ["Built.", "Later."]);
  assert.equal(JSON.parse(await readFile(join(folder, "T-2.json"), "utf8")).description, "");
  const events = await lines(join(home, "boards", id, "events.jsonl"));
  assert.equal(events.filter((event) => event.type === "note" && event.note.text === "Built.").length, 1);
  assert.equal(events.filter((event) => event.type === "created" && event.ticket === "T-2").length, 1);
});

test("a torn last line of the events does not stop the record", async () => {
  const id = await saveBoard();
  const api = make();
  await api.act(id, story("One"));
  await writeFile(join(home, "boards", id, "events.jsonl"), '{"seq": 1, "type": "creat', { flag: "a" });
  await api.act(id, story("Two"));
  const text = await readFile(join(home, "boards", id, "events.jsonl"), "utf8");
  const parsed = text.split("\n").filter(Boolean).flatMap((line) => {
    try {
      return [JSON.parse(line)];
    } catch {
      return [];
    }
  });
  assert.ok(parsed.some((event) => event.seq === 2 && event.type === "created"));
});

test("acts are serialized: parallel creates get their own ids, and a stale revision is refused", async () => {
  const api = make();
  const id = await saveBoard();
  const results = await Promise.all(Array.from({ length: 12 }, (_, i) => api.act(id, story(`Story ${i}`))));
  assert.ok(results.every((result) => result.state));
  const state = await api.readState(id);
  assert.deepEqual(state.tickets.map((ticket) => ticket.id).toSorted(), Array.from({ length: 12 }, (_, i) => `T-${i + 1}`).toSorted());
  assert.equal(state.seq, 12);

  const seen = state.tickets.find((ticket) => ticket.id === "T-1").revision;
  const [first, second] = await Promise.all([
    api.act(id, { type: "move", actor: "human", ticket: "T-1", column: "todo", revision: seen }),
    api.act(id, { type: "move", actor: "human", ticket: "T-1", column: "refinement", revision: seen }),
  ]);
  assert.ok(first.state);
  assert.match(second.refusal, /changed since you read it/);
  assert.equal((await api.readState(id)).tickets.find((ticket) => ticket.id === "T-1").column, "todo");
});

test("listeners hear each successful act after it, and one that throws breaks nothing", async () => {
  const api = make();
  const id = await saveBoard();
  const heard = [];
  api.on(() => {
    throw new Error("a broken listener");
  });
  api.onAct(async () => {
    throw new Error("a broken async listener");
  });
  const off = api.on((boardId, events, state) => heard.push({ boardId, types: events.map((event) => event.type), tickets: state.tickets.length, owed: state.owed }));
  const result = await api.act(id, story("Heard"));
  assert.ok(result.state);
  await api.act(id, { type: "advance", actor: "human", ticket: "T-404" });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(heard.length, 1);
  assert.equal(heard[0].boardId, id);
  assert.ok(heard[0].types.includes("created"));
  assert.equal(heard[0].tickets, 1);
  assert.equal(heard[0].owed, undefined);
  off();
  await api.act(id, story("Not heard"));
  assert.equal(heard.length, 1);

  // A listener may act again: it is called outside the serialized change.
  const again = make();
  let nested = null;
  again.on((boardId, events) => {
    if (events.some((event) => event.type === "created" && event.ticket === "T-3")) nested = again.act(boardId, { type: "note", actor: "human", ticket: "T-3", note: "From a listener." });
  });
  await again.act(id, story("Third"));
  assert.ok((await nested).state);
});

test("ticket ids become file names only in the shape the rules make", async () => {
  const api = make();
  const id = await saveBoard();
  await api.act(id, story("One"));
  for (const bad of ["../state", "T-1/../../x", "T-01", "t-1", "T-", "T-1.json", ""]) {
    assert.equal(await api.readTicket(id, bad), null, bad);
  }
  assert.match((await api.act(id, { type: "note", actor: "human", ticket: "../../boards", note: "x" })).refusal, /no ticket/);
  assert.equal(await api.readTicket("../..", "T-1"), null);
  assert.equal(await api.readState("../.."), null);
});

test("search finds closed tickets by words in their title, description, and notes, bounded", async () => {
  const api = make();
  const id = await saveBoard();
  await api.act(id, story("Login page", "Users sign in with a password."));
  await api.act(id, story("Search box", "Find things fast."));
  await api.act(id, story("Open login rework", "Still open, about the login."));
  await api.act(id, { type: "note", actor: "human", ticket: "T-2", note: "Rejected before because of latency." });
  await api.act(id, { type: "cancel", actor: "human", ticket: "T-1", note: "Not now." });
  await api.act(id, { type: "cancel", actor: "human", ticket: "T-2" });

  assert.deepEqual((await api.searchTickets(id, "login")).map((item) => item.id), ["T-1"]);
  assert.deepEqual((await api.searchTickets(id, "PASSWORD users")).map((item) => item.id), ["T-1"]);
  const found = await api.searchTickets(id, ["latency"]);
  assert.deepEqual(found.map((item) => item.id), ["T-2"]);
  assert.ok(found[0].notes.some((note) => note.text.includes("latency")));
  assert.deepEqual(await api.searchTickets(id, "nothing-like-this"), []);
  assert.deepEqual(await api.searchTickets(id, ""), []);

  for (let i = 0; i < 25; i += 1) {
    const made = await api.act(id, story(`Old idea ${i}`));
    await api.act(id, { type: "cancel", actor: "human", ticket: made.state.tickets.at(-1).id });
  }
  assert.equal((await api.searchTickets(id, "idea")).length, 10);
  assert.equal((await api.searchTickets(id, "idea", { limit: 3 })).length, 3);
});

test("a board begins paused and not started; resuming it starts it, and the flags stay with its state", async () => {
  const api = make();
  const id = await saveBoard();
  const heard = [];
  api.on((boardId, events) => heard.push(events.map((event) => event.type)));
  assert.deepEqual([(await api.readState(id)).paused, (await api.readState(id)).started], [true, false], "a new board does nothing until the person starts it");
  assert.deepEqual([(await api.readState(PREDEFINED_ID)).paused, (await api.readState(PREDEFINED_ID)).started], [true, false], "so does a predefined one");
  await api.act(id, story("Before the start"));
  assert.equal((await api.readState(id)).paused, true, "an act keeps the flag");
  assert.equal(JSON.parse(await readFile(join(home, "boards", id, "state.json"), "utf8")).paused, true);
  await api.resume(id);
  assert.deepEqual([(await api.readState(id)).paused, (await api.readState(id)).started], [false, true]);
  await api.pause(id);
  assert.deepEqual([(await api.readState(id)).paused, (await api.readState(id)).started], [true, true], "a pause after the start keeps it started");
  assert.equal(heard.length, 3);
  assert.ok(heard[0].includes("created"));
  assert.deepEqual(heard[1], ["resumed"]);
  assert.deepEqual(heard[2], ["paused"]);
  assert.equal(await api.pause("2e0a0b00-0000-4000-8000-00000000ffff"), null);
  // A state stored before the flag existed was running: it reads as started.
  await writeFile(join(home, "boards", id, "state.json"), JSON.stringify({ tickets: [], counters: { ticket: 0, arrival: 0 }, idle: {}, paused: false, seq: 0 }));
  assert.deepEqual([(await api.readState(id)).paused, (await api.readState(id)).started], [false, true]);
});

test("a board's <source> directory is the folder the server runs from, when the board is read", async () => {
  const api = make({ readPredefined: async () => [{ ...predefined(), source: { folder: "<source>", base: "", setup: "" } }], sourceRoot: "/the/source" });
  assert.equal((await api.readBoard(PREDEFINED_ID)).source.folder, "/the/source");
});

test("predefined boards come first, marked builtin, and their options are the user's", async () => {
  const api = make();
  const id = await saveBoard();
  const boards = await api.readBoards();
  assert.deepEqual(boards.map((board) => [board.id, Boolean(board.builtin)]), [[PREDEFINED_ID, true], [id, false]]);
  assert.deepEqual(boards[0].folder, ["LittleWhale"]);
  assert.equal((await api.readBoard(PREDEFINED_ID)).settings.reviewLimit, 5);
  assert.equal(await api.readBoard("2e0a0b00-0000-4000-8000-00000000ffff"), null);
});

// Routes served by the handler alone, so that a predefined board can be given.

async function serve(api) {
  const server = createServer(async (req, res) => {
    const path = new URL(req.url, "http://x").pathname;
    try {
      if (!(await api(req, res, path))) json(res, 404, { error: "Not found" });
    } catch (error) {
      json(res, 500, { error: error.message });
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, path, body) => {
    const response = await fetch(base + path, { method, headers: body === undefined ? {} : { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: response.status, body: await response.json() };
  };
  return { call, close: () => new Promise((resolve) => server.close(resolve)) };
}

test("a predefined board's definition is read-only, but its settings, source, and workflows are kept apart", async () => {
  const api = make({ readWorkflowIds: async () => new Set(["wf-other", ...definition().actors.map((actor) => actor.workflowId).filter(Boolean)]) });
  const { call, close } = await serve(api);
  try {
    assert.equal((await call("PUT", `/api/boards/${PREDEFINED_ID}`, definition())).status, 403);
    assert.equal((await call("DELETE", `/api/boards/${PREDEFINED_ID}`)).status, 403);
    const changed = await call("PUT", `/api/boards/${PREDEFINED_ID}/settings`, {
      settings: { reviewLimit: 2, humanInTheLoop: false },
      source: { folder: "/tmp/project", base: "main" },
      workflows: { developer: "wf-other" },
    });
    assert.equal(changed.status, 200);
    assert.equal(changed.body.settings.reviewLimit, 2);
    assert.equal(changed.body.actors.find((actor) => actor.id === "developer").workflowId, "wf-other");
    const read = (await call("GET", `/api/boards/${PREDEFINED_ID}`)).body;
    assert.equal(read.builtin, true);
    assert.equal(read.settings.humanInTheLoop, false);
    assert.equal(read.source.folder, "/tmp/project");
    const options = JSON.parse(await readFile(join(home, "board-options.json"), "utf8"));
    assert.deepEqual(Object.keys(options.boards), [PREDEFINED_ID]);
    assert.deepEqual(options.boards[PREDEFINED_ID].workflows, { developer: "wf-other" });
    await assert.rejects(stat(join(home, "boards.json")), { code: "ENOENT" });

    // Problems of the settings are answered as the rules give them.
    const bad = await call("PUT", `/api/boards/${PREDEFINED_ID}/settings`, { settings: { reviewLimit: 0 }, workflows: { developer: "wf-missing" } });
    assert.equal(bad.status, 400);
    assert.ok(bad.body.problems.some((problem) => /review limit/.test(problem)));
    assert.ok(bad.body.problems.some((problem) => /wf-missing/.test(problem)));
    assert.equal((await call("PUT", `/api/boards/${PREDEFINED_ID}/settings`, { columns: [] })).status, 400);

    // A copy takes the board as the user sees it, options included, and is the user's own.
    const copy = await call("POST", "/api/boards", { copyOf: PREDEFINED_ID });
    assert.equal(copy.status, 201);
    assert.notEqual(copy.body.id, PREDEFINED_ID);
    assert.equal(copy.body.builtin, undefined);
    assert.equal(copy.body.settings.reviewLimit, 2);
    assert.equal(copy.body.name, "Predefined board (copy)");
    assert.equal((await call("DELETE", `/api/boards/${copy.body.id}`)).status, 200);

    // Its tickets are the user's too.
    const created = await call("POST", `/api/boards/${PREDEFINED_ID}/actions`, { action: "create", ticketType: "story", title: "On a predefined board", column: "backlog" });
    assert.equal(created.status, 200);
  } finally {
    await close();
  }
});

/** The lines of a log that parse, passing over a torn one. */
const wholeLines = async (file) =>
  (await readFile(file, "utf8")).split("\n").filter(Boolean).flatMap((line) => {
    try {
      return [JSON.parse(line)];
    } catch {
      return [];
    }
  });

test("the events log holds each transition's events exactly once, also after a crash and a torn append", async () => {
  const id = await saveBoard();
  const api = make();
  const file = join(home, "boards", id, "events.jsonl");
  const expected = [];
  const record = (result) => expected.push(...result.events.map((event) => ({ seq: result.state.seq, ...event })));
  record(await api.act(id, story("One", "First.")));
  record(await api.act(id, { type: "note", actor: "human", ticket: "T-1", note: "A note." }));
  record(await api.act(id, { type: "create", actor: "human", ticketType: "development", title: "Build it", column: "todo" }));
  record(await api.act(id, { type: "take", actor: "developer", ticket: "T-2" }));
  assert.deepEqual(await lines(file), expected);

  // A crash after the state's write: the events of that transition are written by the next act, once.
  const crashing = make({
    writeState: async (path, value) => {
      if (path.includes(join("boards", id, "tickets"))) throw new Error("crash");
      return writeState(path, value);
    },
  });
  await assert.rejects(crashing.act(id, { type: "note", actor: "human", ticket: "T-1", note: "Crashed." }), /crash/);
  const owed = JSON.parse(await readFile(join(home, "boards", id, "state.json"), "utf8")).owed;
  expected.push(...owed.events.map((event) => ({ seq: owed.seq, ...event })));
  const restarted = make();
  record(await restarted.act(id, { type: "advance", actor: "developer", ticket: "T-2", note: "Built." }));
  assert.deepEqual(await lines(file), expected);
  const batch = expected.filter((event) => event.seq === expected.at(-1).seq);
  assert.ok(batch.length >= 3, "the advance writes several events in one append");

  // An append torn after the first of its lines: the next act appends the rest of that transition, then its own.
  const text = await readFile(file, "utf8");
  const kept = text.split("\n").filter(Boolean);
  const cut = kept.slice(0, kept.length - batch.length + 1).join("\n");
  await writeFile(file, `${cut}\n${kept.at(-batch.length + 1).slice(0, 10)}`);
  record(await make().act(id, { type: "note", actor: "human", ticket: "T-1", note: "After the tear." }));
  assert.deepEqual(await wholeLines(file), expected);
});

test("a definition that would strand open tickets with an actor or a type it removes is refused", async () => {
  const fields = { types: [...TYPES, "spike"], columns: [...definition().columns, { id: "parking", name: "Parking", role: "none" }] };
  const id = await saveBoard(fields);
  const api = make();
  await api.act(id, { type: "create", actor: "human", ticketType: "development", title: "Build it", column: "todo" });
  await api.act(id, { type: "take", actor: "developer", ticket: "T-1" });
  await api.act(id, { type: "create", actor: "human", ticketType: "spike", title: "Try it", column: "backlog" });
  assert.ok((await api.act(id, { type: "move", actor: "human", ticket: "T-2", column: "parking" })).state);
  const stored = await readFile(join(home, "boards.json"), "utf8");
  const { call, close } = await serve(api);
  try {
    const base = definition(fields);
    const noDeveloper = await call("PUT", `/api/boards/${id}`, { ...base, actors: base.actors.filter((actor) => actor.id !== "developer") });
    assert.equal(noDeveloper.status, 409);
    assert.match(noDeveloper.body.error, /T-1/);
    assert.match(noDeveloper.body.error, /developer/);
    const noSpike = await call("PUT", `/api/boards/${id}`, { ...base, types: TYPES });
    assert.equal(noSpike.status, 409);
    assert.match(noSpike.body.error, /T-2/);
    assert.match(noSpike.body.error, /spike/);
    const human = base.actors.find((actor) => actor.kind === "human");
    const renamedHuman = await call("PUT", `/api/boards/${id}`, { ...base, actors: base.actors.map((actor) => (actor === human ? { ...actor, id: "person" } : actor)) });
    assert.equal(renamedHuman.status, 409, "the tickets' creator, human, would no longer exist");
    const noParking = await call("PUT", `/api/boards/${id}`, { ...base, columns: definition().columns });
    assert.equal(noParking.status, 409);
    assert.match(noParking.body.error, /T-2 are in columns this definition removes/);
    assert.equal(await readFile(join(home, "boards.json"), "utf8"), stored, "the definition is unchanged");

    // Once the tickets are closed, the definition may drop what they used.
    await api.act(id, { type: "cancel", actor: "human", ticket: "T-2" });
    assert.equal((await call("PUT", `/api/boards/${id}`, { ...base, types: TYPES })).status, 200);
  } finally {
    await close();
  }
});

test("a settings change sent while the definition changes keeps the definition's change", async () => {
  const id = await saveBoard();
  const ids = new Set(definition().actors.map((actor) => actor.workflowId).filter(Boolean));
  let release;
  const gate = new Promise((resolve) => (release = resolve));
  let calls = 0;
  const api = make({
    readWorkflowIds: async () => {
      if (++calls === 1) await gate;
      return ids;
    },
  });
  const { call, close } = await serve(api);
  try {
    const settings = call("PUT", `/api/boards/${id}/settings`, { settings: { reviewLimit: 2 } });
    while (calls === 0) await new Promise((resolve) => setTimeout(resolve, 5));
    assert.equal((await call("PUT", `/api/boards/${id}`, definition({ name: "Renamed" }))).status, 200);
    release();
    assert.equal((await settings).status, 200);
    const board = await api.readBoard(id);
    assert.equal(board.name, "Renamed");
    assert.equal(board.settings.reviewLimit, 2);
  } finally {
    await close();
  }
});

test("a predefined board's settings answer a sentence, not a failure, when its file changed meanwhile", async () => {
  let reads = 0;
  const api = make({ readPredefined: async () => (++reads >= 3 ? [] : [predefined()]) });
  const { call, close } = await serve(api);
  try {
    const answer = await call("PUT", `/api/boards/${PREDEFINED_ID}/settings`, { settings: { reviewLimit: 2 } });
    assert.notEqual(answer.status, 500, answer.body.error);
  } finally {
    await close();
  }
});

test("stored data that does not read is never written over", async () => {
  const id = await saveBoard();
  const api = make();
  await api.act(id, story("One"));
  const stateFile = join(home, "boards", id, "state.json");
  await writeFile(stateFile, '{"tickets": [');
  const refused = await api.act(id, story("Two"));
  assert.match(refused.refusal, /state\.json/);
  assert.equal(await readFile(stateFile, "utf8"), '{"tickets": [');
  await assert.rejects(api.pause(id), /state\.json/);
  assert.equal(await readFile(stateFile, "utf8"), '{"tickets": [');

  const { call, close } = await serve(api);
  try {
    // A board that no longer passes the rules is not shown, but kept as it is when the others change.
    const odd = { id: "3e0a0b00-0000-4000-8000-000000000003", name: "Odd", columns: "not a list" };
    await writeFile(join(home, "boards.json"), JSON.stringify({ boards: [{ ...definition(), id }, odd] }));
    assert.deepEqual((await api.readBoards()).filter((board) => !board.builtin).map((board) => board.id), [id]);
    const added = await call("POST", "/api/boards", definition({ name: "Added" }));
    assert.equal(added.status, 201);
    assert.equal((await call("PUT", `/api/boards/${added.body.id}/settings`, { settings: { reviewLimit: 3 } })).status, 200);
    assert.equal((await call("DELETE", `/api/boards/${added.body.id}`)).status, 200);
    const kept = JSON.parse(await readFile(join(home, "boards.json"), "utf8")).boards;
    assert.deepEqual(kept.find((board) => board.id === odd.id), odd);

    // A boards.json that does not parse is not replaced by the next board added.
    await writeFile(join(home, "boards.json"), '{"boards": [');
    const broken = await call("POST", "/api/boards", definition({ name: "Lost?" }));
    assert.equal(broken.status, 500);
    assert.match(broken.body.error, /boards\.json/);
    assert.equal(await readFile(join(home, "boards.json"), "utf8"), '{"boards": [');
  } finally {
    await close();
  }
});

test("deleting a board asks first, then tells listeners", async () => {
  const id = await saveBoard();
  const asked = [];
  let refuse = true;
  const api = make({
    beforeDelete: async (board) => {
      asked.push({ id: board.id, folder: await stat(join(home, "boards", board.id)).then(() => true, () => false) });
      if (refuse) throw new Error("A run of this board is in progress.");
    },
  });
  await api.act(id, story("One"));
  const heard = [];
  api.on((boardId, events, state) => heard.push({ boardId, types: events.map((event) => event.type), state }));
  const { call, close } = await serve(api);
  try {
    const refused = await call("DELETE", `/api/boards/${id}`);
    assert.equal(refused.status, 409);
    assert.match(refused.body.error, /in progress/);
    assert.ok(await stat(join(home, "boards", id)));
    refuse = false;
    assert.equal((await call("DELETE", `/api/boards/${id}`)).status, 200);
    assert.deepEqual(asked, [{ id, folder: true }, { id, folder: true }]);
    await assert.rejects(stat(join(home, "boards", id)), { code: "ENOENT" });
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(heard, [{ boardId: id, types: ["deleted"], state: null }]);
  } finally {
    await close();
  }
});

test("a board the pump paused to ask about its folder is resumed once the folder is made a repository; any other stays paused", async () => {
  let problem = { message: "The folder holds files and is not a git repository.", ask: "make", folder: "/tmp/site" };
  const made = [];
  const api = make({ pumpStatus: () => ({ problem }), makeRepository: async (board) => (made.push(board.source.folder), { made: true }) });
  const id = await saveBoard({ source: { folder: "/tmp/site", base: "", setup: "" } });
  await api.resume(id);
  await api.pause(id);
  const { call, close } = await serve(api);
  try {
    assert.deepEqual((await call("POST", `/api/boards/${id}/directory`, { make: true })).body, { made: true });
    assert.deepEqual(made, ["/tmp/site"]);
    assert.equal((await api.readState(id)).paused, false, "resumed: the pump's resume clears its problem");
    // Paused for anything else, or never started: the board stays as the person left it.
    await api.pause(id);
    problem = "The workflow of Developer is gone.";
    await call("POST", `/api/boards/${id}/directory`, { make: true });
    assert.equal((await api.readState(id)).paused, true);
    const fresh = await saveBoard({ id: "2e0a0b00-0000-4000-8000-000000000003", source: { folder: "/tmp/site", base: "", setup: "" } });
    problem = { message: "The folder holds files and is not a git repository.", ask: "make", folder: "/tmp/site" };
    await call("POST", `/api/boards/${fresh}/directory`, { make: true });
    assert.deepEqual([(await api.readState(fresh)).paused, (await api.readState(fresh)).started], [true, false]);
  } finally {
    await close();
  }
});
