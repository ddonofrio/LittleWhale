// The pump of Kanban boards (web/board-pump.mjs) with a real boards API on a temporary home, and stand-ins for the
// runs (launched, changed, and ended by the test, as the engine would) and for the workspaces (git is tested in
// board-workspaces.test.mjs). A team's verdict is given the way its tools give it: through `boards.act` in its name.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, before, beforeEach, test } from "node:test";
import { KIND_TEXT } from "../board-messages.mjs";
import { PUMP_LIMITS, PUMP_TEXT, boardPump, endActs, keyOf, launchInputs, queueRecords, readRulesTemplate, waitAfter } from "../board-pump.mjs";
import { boardsApi } from "../boards-api.mjs";
import { LIMITS, defaultBoard } from "../public/board.js";

let root;
let home;
let count = 0;
const BOARD = "3e0a0b00-0000-4000-8000-000000000003";

before(async () => {
  root = await mkdtemp(join(tmpdir(), "littlewhale-pump-"));
});
after(async () => {
  await rm(root, { recursive: true, force: true });
});
beforeEach(async () => {
  home = join(root, `home-${++count}`);
  await mkdir(home, { recursive: true });
});

async function writeState(file, value) {
  await mkdir(dirname(file), { recursive: true });
  const temporary = `${file}.${process.pid}.${Math.random().toString(16).slice(2)}.tmp`;
  await writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`);
  await rename(temporary, file);
}

function serializer() {
  let writing = Promise.resolve();
  return (task) => (writing = writing.catch(() => {}).then(task));
}

function json(res, status, value) {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(value));
}

/** The time of the board's acts and of the runs: a second later at each reading, across the whole file. */
let tick = 0;
const later = () => new Date(Date.UTC(2026, 11, 13, 12, 0, 0) + ++tick * 1000).toISOString();

/** A clock the test moves: its timers fire when it is advanced past them. */
function fakeClock(start = Date.UTC(2026, 11, 13, 12, 0, 0)) {
  let now = start;
  let next = 0;
  const timers = new Map();
  return {
    now: () => now,
    setTimeout: (fn, ms) => {
      timers.set(++next, { at: now + ms, fn });
      return next;
    },
    clearTimeout: (handle) => timers.delete(handle),
    advance(ms) {
      now += ms;
      for (const [handle, timer] of [...timers]) {
        if (timer.at <= now) {
          timers.delete(handle);
          timer.fn();
        }
      }
    },
    iso: () => new Date(now).toISOString(),
  };
}

/** Runs as the runs API gives them to a board, started, changed, and ended by the test. */
function fakeRuns(clock) {
  const runs = new Map();
  const listeners = new Set();
  const launches = [];
  let n = 0;
  const workflow = { nodes: [{ id: "start", kind: "user" }, { id: "lead", kind: "harness" }, { id: "end", kind: "user" }] };
  const tell = (kind, reason, run) => {
    for (const listener of listeners) listener({ kind, reason, run: structuredClone(run) });
  };
  const api = {
    launches,
    launch: async (body) => {
      const id = `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;
      const session = body.session ? `branch-${n}-of-${body.session.id}` : `s-${n}`;
      const run = {
        id, status: "running", startedAt: later(), workflowId: body.workflowId, workflow, board: { ...body.board },
        sessions: { lead: session }, resume: body.session ? { node: body.session.node, session: body.session.id, fork: body.session.fork } : null,
        messages: [{ from: "start", to: ["lead"], text: body.message.text }], turn: null, waitingOn: ["lead"],
      };
      runs.set(id, run);
      launches.push({ body, run });
      return { status: 201, run: structuredClone(run) };
    },
    onChange: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    readBoardRuns: async (boardId) => [...runs.values()].filter((run) => run.board.id === boardId).map((run) => ({
      id: run.id, ticket: run.board.ticket, arrival: run.board.arrival, actor: run.board.actor, start: run.board.start, status: run.status,
      startedAt: run.startedAt, endedAt: run.endedAt ?? null, tokens: run.endedAt ? { input: 10, output: 5 } : null, cost: run.endedAt ? 0.01 : null,
      active: run.status === "running" || run.status === "paused",
    })),
    findRun: async (id) => (runs.has(id) ? structuredClone(runs.get(id)) : null),
    readEnvironments: async () => [],
    readLogGroups: async () => [],
    stopped: [],
    stop: async (id) => {
      api.stopped.push(id);
      api.end(id, "stopped");
    },
    /** End a run as the engine would: finished by its team's answer, or stopped. */
    end(id, status = "finished") {
      const run = runs.get(id);
      if (run.status !== "running" && run.status !== "paused") return;
      Object.assign(run, { status, endedAt: later(), waitingOn: [], turn: null });
      tell("ended", status, run);
    },
    /** The team's answer was an error: the run comes to the user's turn. */
    errorAnswer(id, text = "The provider answered 402: no credit left.") {
      const run = runs.get(id);
      Object.assign(run, { waitingOn: [], turn: "start" });
      run.messages.push({ from: "lead", to: ["start"], text, error: true });
      tell("waiting", "turn", run);
    },
    change(id, kind, reason, fields = {}) {
      const run = runs.get(id);
      Object.assign(run, fields);
      tell(kind, reason, run);
    },
    last: () => launches.at(-1),
    /** Forget a run's record, as when the person deletes it. */
    forget: (id) => runs.delete(id),
  };
  return api;
}

/** Workspaces as the pump calls them, each call recorded. */
function fakeWorkspaces() {
  const calls = [];
  const record = (name, answer) => async (folder, options) => {
    calls.push({ name, folder, options: structuredClone(Object.fromEntries(Object.entries(options ?? {}).filter(([, value]) => typeof value !== "function"))) });
    return typeof answer === "function" ? answer(folder, options) : answer;
  };
  const api = {
    calls,
    fastForward: { merged: true, head: "abc" },
    prepareAnswer: { base: "main", created: [], initialized: false, note: null },
    workFolder: (boardId, ticketId) => `/home/boards/${boardId}/work/${ticketId}`,
    prepare: record("prepare", () => api.prepareAnswer),
    branch: record("branch", (folder, { ticket }) => ({ branch: ticket.branch ?? `kanban/${ticket.id}` })),
    open: record("open", (folder, { boardId, ticket }) => {
      api.closed.delete(api.workFolder(boardId, ticket.id));
      return { branch: ticket.branch ?? `kanban/${ticket.id}`, folder: `/home/boards/${boardId}/work/${ticket.id}` };
    }),
    mergeFolder: record("mergeFolder", (folder, { into, holder }) => (holder ? { folder: holder, branch: into, worktree: true } : { folder, branch: into, worktree: false })),
    closeAnswer: { removed: true, branch: null, deleted: [], discarded: { files: [], count: 0 } },
    /** The work folders closed, and not opened again since. */
    closed: new Set(),
    close: record("close", (folder, { boardId, ticketId }) => {
      api.closed.add(api.workFolder(boardId, ticketId));
      return api.closeAnswer;
    }),
    exists: async (folder) => !api.closed.has(folder),
    /** What each folder holds uncommitted, by folder; clean when not given. */
    dirty: {},
    uncommitted: record("uncommitted", (folder) => api.dirty[folder] ?? { files: [], count: 0, halfway: [] }),
    discard: record("discard", (folder) => ({ discarded: { files: api.dirty[folder]?.files ?? [], count: api.dirty[folder]?.count ?? 0 }, halfway: [] })),
    sweep: record("sweep", { closed: [], errors: [] }),
    fastForwardCall: null,
    authorFor: async (creator) => ({ author: { name: "Pat Person", email: "pat@example.com" }, trailer: creator?.kind === "human" ? "Co-authored-by: LittleWhale <agent@littlewhale.invalid>" : "", env: { GIT_AUTHOR_NAME: "Pat Person" }, note: null }),
  };
  api.fastForward = record("fastForward", () => api.fastForwardAnswer ?? { merged: true, head: "abc" });
  return api;
}

/** A development board with Self-Improvement's PM, its teams on workflows, working in `/project`. */
function definition(fields = {}) {
  const board = defaultBoard();
  board.id = BOARD;
  board.name = "Galaxy";
  board.actors = board.actors.map((actor) => (actor.kind === "team" ? { ...actor, workflowId: `wf-${actor.id}` } : actor));
  board.source = { folder: "/project", setup: "" };
  // One call at a time, so that the order of the calls is the queue's; the tests of several calls set their own.
  board.settings = { ...board.settings, humanInTheLoop: false, concurrency: 1 };
  return { ...board, ...fields };
}

/** The boards API, the stand-ins, and a started pump, on the test's home. */
async function rig({ board = definition(), clock = fakeClock(), runs = null, workspaces = fakeWorkspaces(), start = true, pumpRef = { pump: null } } = {}) {
  await writeFile(join(home, "boards.json"), JSON.stringify({ boards: [board] }));
  const runsApi = runs ?? fakeRuns(clock);
  const boards = boardsApi({
    home, readJson: async () => null, json, writeState, serialize: serializer(), now: later,
    beforeDelete: (value) => pumpRef.pump.beforeDelete(value), pumpStatus: (id, value) => pumpRef.pump?.status(id, value) ?? null,
  });
  // A board does nothing until the person starts it: the rig's board is started.
  if (!(await boards.readState(BOARD)).started) await boards.resume(BOARD);
  current = { runs: runsApi };
  const logged = [];
  const pump = boardPump({ boards, runs: runsApi, workspaces, rules: async () => [{ path: "AGENTS.md", text: "rules" }], clock, log: (message) => logged.push(message), home, writeState });
  pumpRef.pump = pump;
  if (start) await pump.start();
  const settle = () => pump.settle(BOARD);
  await settle();
  return { boards, runs: runsApi, workspaces, pump, clock, settle, logged, pumpRef };
}

/** The runs of the rig made last: a team acts in the name of its call in progress, as the board's tools do. */
let current = null;
const act = async (boards, action) => {
  const own = current && action.actor !== "human" && action.run === undefined ? await current.runs.readBoardRuns(BOARD).then((records) => records.findLast((record) => record.active && record.actor === action.actor)) : null;
  const answer = await boards.act(BOARD, own ? { ...action, run: own.id } : action);
  assert.equal(answer.refusal, undefined, answer.refusal);
  return answer;
};
/** The board without some of its actors. */
const withoutActors = (...ids) => definition({ actors: definition().actors.filter((actor) => !ids.includes(actor.id)) });
/** The person moves a ticket, with the revision it has now. */
const move = async (boards, id, column) => act(boards, { type: "move", actor: "human", ticket: id, column, revision: (await ticket(boards, id)).revision });
const ticket = async (boards, id) => (await boards.readState(BOARD)).tickets.find((item) => item.id === id);
/** The line of a call's first message that says what kind of call it is, or what came back: its second. */
const kindLine = (call) => call.body.message.text.split("\n")[1];
const story = (title) => ({ type: "create", actor: "human", ticketType: "story", title, description: `${title}, described.` });

test("one run per board at a time, whatever the storm of kicks, and the queue finishes before it starts", async () => {
  const { boards, runs, pump, settle } = await rig({ board: withoutActors("pm") });
  await act(boards, story("First"));
  await act(boards, story("Second"));
  await Promise.all(Array.from({ length: 50 }, () => pump.kick(BOARD)));
  await settle();
  assert.equal(runs.launches.length, 1);
  assert.deepEqual(runs.last().body.board, { id: BOARD, ticket: "T-1", arrival: 1, actor: "viability", start: "fresh" });
  assert.equal((await ticket(boards, "T-1")).assignee, "viability");
  // A verdict in the team's name, kicks meanwhile: still nothing new while the run goes on.
  await act(boards, { type: "advance", actor: "viability", ticket: "T-1" });
  await Promise.all(Array.from({ length: 20 }, () => pump.kick(BOARD)));
  await settle();
  assert.equal(runs.launches.length, 1);
  assert.equal(pump.status(BOARD).running[0].ticket, "T-1");
  runs.end(runs.last().run.id);
  await settle();
  // T-1 went on to Refinement, handed over: work in flight, of the oldest story, it goes ahead of T-2, not started.
  assert.equal(runs.launches.length, 2);
  assert.deepEqual(runs.last().body.board, { id: BOARD, ticket: "T-1", arrival: 3, actor: "architect", start: "fresh" });
  assert.equal(runs.last().body.workflowId, "wf-architect");
  assert.equal(runs.last().body.environment.folder, "/project");
  // The call was recorded on T-1 with its start and tokens.
  const text = await boards.readTicket(BOARD, "T-1");
  assert.deepEqual(text.calls.map((call) => [call.run, call.actor, call.start, call.tokens.input]), [[runs.launches[0].run.id, "viability", "fresh", 10]]);
});

test("every row of the context map launches the team it names, fresh or resumed, with the message of its kind", async () => {
  const board = definition();
  const { boards, runs, workspaces, settle } = await rig({ board });
  const launched = () => runs.last();
  const finish = async () => {
    runs.end(launched().run.id);
    await settle();
  };
  // 1: the PM has nothing open: fresh, idle. It creates a story; its context is saved with it.
  let call = launched();
  assert.deepEqual([call.body.board.actor, call.body.board.ticket, call.body.board.start], ["pm", null, "fresh"]);
  assert.match(call.body.message.text, /\nNothing of yours is open/);
  assert.equal(call.body.session, undefined);
  await act(boards, { type: "create", actor: "pm", ticketType: "story", title: "Orbits", description: "Planets orbit a star." });
  await finish();
  assert.deepEqual((await ticket(boards, "T-1")).snapshots.pm, { session: "s-1", run: runs.launches[0].run.id });
  // 2: viability takes the story fresh, and asks its creator about it; its context is saved, to get the story back.
  call = launched();
  const viabilityRun = call.run;
  assert.deepEqual([call.body.board.actor, call.body.board.ticket, call.body.board.start], ["viability", "T-1", "fresh"]);
  assert.match(call.body.message.text, /\nA ticket to take: T-1, a story ticket/);
  assert.match(call.body.message.text, /Planets orbit a star\./);
  await act(boards, { type: "ask", actor: "viability", ticket: "T-1", note: "Too vague: which planets?" });
  await finish();
  // 3 (and 8a): the PM is resumed on its snapshot, a branch of it, with the reasons.
  call = launched();
  assert.deepEqual([call.body.board.actor, call.body.board.ticket, call.body.board.start], ["pm", "T-1", "resumed"]);
  assert.deepEqual(call.body.session, { node: "lead", id: "s-1", fork: true });
  assert.match(call.body.message.text, /\nA story you created came back to Feedback: T-1\./);
  assert.match(call.body.message.text, /Too vague: which planets\?/);
  assert.doesNotMatch(call.body.message.text, /Planets orbit a star\./);
  await act(boards, { type: "reopen", actor: "pm", ticket: "T-1", note: "The eight planets of the solar system." });
  const answering = call.run;
  await finish();
  // Reopened, the story goes back to Backlog, where it was asked about: viability takes it again on its context, with
  // the note, its creator's answer to the question its ask wrote.
  call = launched();
  assert.deepEqual([call.body.board.actor, call.body.board.start], ["viability", "resumed"]);
  assert.deepEqual(call.body.session, { node: "lead", id: viabilityRun.sessions.lead, fork: true });
  assert.equal(kindLine(call), KIND_TEXT.answered({ id: "T-1" }, "Product manager"));
  assert.match(call.body.message.text, /The eight planets of the solar system\./);
  await act(boards, { type: "advance", actor: "viability", ticket: "T-1" });
  await finish();
  // 4: the architect takes the story fresh, writes a task and its QA, and advances; its context is saved with each.
  call = launched();
  assert.deepEqual([call.body.board.actor, call.body.board.ticket, call.body.board.start], ["architect", "T-1", "fresh"]);
  assert.equal(call.body.environment.folder, "/project");
  await act(boards, { type: "create", actor: "architect", working: "T-1", parent: "T-1", ticketType: "development", title: "Step", description: "The gravity step." });
  await act(boards, { type: "create", actor: "architect", working: "T-1", parent: "T-1", ticketType: "qa", title: "Test orbits", description: "Play it.", dependsOn: ["T-2"] });
  await act(boards, { type: "advance", actor: "architect", ticket: "T-1" });
  const architectRun = launched().run;
  await finish();
  assert.deepEqual((await ticket(boards, "T-2")).snapshots.architect, { session: architectRun.sessions.lead, run: architectRun.id });
  assert.deepEqual((await ticket(boards, "T-3")).snapshots.architect, { session: architectRun.sessions.lead, run: architectRun.id });
  // 5: the developer takes its task fresh, in a worktree on a branch cut from the story's, made now.
  call = launched();
  assert.deepEqual([call.body.board.actor, call.body.board.ticket, call.body.board.start], ["developer", "T-2", "fresh"]);
  assert.deepEqual(workspaces.calls.filter((item) => item.name === "branch").map((item) => item.options.ticket.id), ["T-1"]);
  const opened = workspaces.calls.find((item) => item.name === "open");
  assert.deepEqual([opened.options.ticket.id, opened.options.parentBranch], ["T-2", "kanban/T-1"]);
  assert.equal((await ticket(boards, "T-1")).branch, "kanban/T-1");
  assert.equal((await ticket(boards, "T-2")).branch, "kanban/T-2");
  assert.equal(call.body.environment.folder, `/home/boards/${BOARD}/work/T-2`);
  assert.match(call.body.message.text, /The gravity step\./);
  assert.match(call.body.message.text, /Its parent T-1/);
  assert.match(call.body.message.text, /git commit --author="Pat Person <pat@example.com>"/);
  await act(boards, { type: "advance", actor: "developer", ticket: "T-2" });
  const developerRun = launched().run;
  await finish();
  // 5a: the peer reviewer, fresh, in the task's worktree, given what the coder was given and never its conversation.
  call = launched();
  assert.deepEqual([call.body.board.actor, call.body.board.ticket, call.body.board.start], ["reviewer", "T-4", "fresh"]);
  assert.equal(call.body.session, undefined);
  assert.equal(call.body.environment.folder, `/home/boards/${BOARD}/work/T-2`);
  assert.match(call.body.message.text, /Its parent T-2/);
  assert.match(call.body.message.text, /The gravity step\./);
  assert.match(call.body.message.text, /This folder is the worktree of the change under review/);
  await act(boards, { type: "ask", actor: "reviewer", ticket: "T-4", note: "The step has no test for two bodies." });
  await finish();
  // The coder takes its task again on the context it had (8b's mechanism), with the review's notes.
  call = launched();
  assert.deepEqual([call.body.board.actor, call.body.board.ticket, call.body.board.start], ["developer", "T-2", "resumed"]);
  assert.deepEqual(call.body.session, { node: "lead", id: developerRun.sessions.lead, fork: true });
  assert.equal(kindLine(call), KIND_TEXT.reviewed({ id: "T-2" }));
  assert.match(call.body.message.text, /The step has no test for two bodies\./);
  await act(boards, { type: "advance", actor: "developer", ticket: "T-2" });
  await finish();
  call = launched();
  assert.deepEqual([call.body.board.actor, call.body.board.ticket], ["reviewer", "T-5"]);
  await act(boards, { type: "advance", actor: "reviewer", ticket: "T-5" });
  await finish();
  // 6: the architect is resumed on the snapshot of its grooming, for the resolved task, with where the branch is.
  call = launched();
  assert.deepEqual([call.body.board.actor, call.body.board.ticket, call.body.board.start], ["architect", "T-2", "resumed"]);
  assert.deepEqual(call.body.session, { node: "lead", id: architectRun.sessions.lead, fork: true });
  assert.match(call.body.message.text, /\nA ticket you created came back resolved: T-2\./);
  // It works where the work is: the task's worktree, which the merger's choice of folder finds holding its branch.
  assert.equal(call.body.environment.folder, `/home/boards/${BOARD}/work/T-2`);
  const looked = workspaces.calls.findLast((item) => item.name === "mergeFolder");
  assert.deepEqual([looked.options.ticketId, looked.options.into, looked.options.holder], ["T-2", "kanban/T-2", `/home/boards/${BOARD}/work/T-2`]);
  await act(boards, { type: "approve", actor: "architect", ticket: "T-2" });
  await finish();
  // Done authorizes the merge: a fast-forward into the story's branch, so the task is merged and its worktree closed.
  const forward = workspaces.calls.find((item) => item.name === "fastForward");
  assert.deepEqual([forward.options.branch, forward.options.into], ["kanban/T-2", "kanban/T-1"]);
  assert.equal((await ticket(boards, "T-2")).column, "merged");
  assert.ok(workspaces.calls.some((item) => item.name === "close" && item.options.ticketId === "T-2" && item.options.keepBranch === true));
  // 5 for QA, then 7: QA finds a bug, files an issue, and advances its ticket in the same call, which sends the ticket
  // back to wait for the issue; its context is saved with the issue.
  call = launched();
  assert.deepEqual([call.body.board.actor, call.body.board.ticket, call.body.board.start], ["qa", "T-3", "fresh"]);
  await act(boards, { type: "create", actor: "qa", working: "T-3", ticketType: "issue", title: "Planets fall into the sun", description: "After ten orbits." });
  await act(boards, { type: "advance", actor: "qa", ticket: "T-3" });
  const qaRun = launched().run;
  await finish();
  assert.deepEqual((await ticket(boards, "T-6")).snapshots.qa, { session: qaRun.sessions.lead, run: qaRun.id });
  assert.equal((await ticket(boards, "T-3")).attempts, 0);
  call = launched();
  assert.deepEqual([call.body.board.actor, call.body.board.ticket, call.body.board.start], ["developer", "T-6", "fresh"]);
  await act(boards, { type: "advance", actor: "developer", ticket: "T-6" });
  await finish();
  await act(boards, { type: "advance", actor: "reviewer", ticket: launched().body.board.ticket });
  await finish();
  // 8: the issue resolved goes back to QA, resumed on the context it filed it with.
  call = launched();
  assert.deepEqual([call.body.board.actor, call.body.board.ticket, call.body.board.start], ["qa", "T-6", "resumed"]);
  assert.deepEqual(call.body.session, { node: "lead", id: qaRun.sessions.lead, fork: true });
  await act(boards, { type: "approve", actor: "qa", ticket: "T-6" });
  await finish();
  // The QA ticket that waited for the issue comes back to QA on the context it handed it over with.
  call = launched();
  assert.deepEqual([call.body.board.actor, call.body.board.ticket, call.body.board.start], ["qa", "T-3", "resumed"]);
  assert.deepEqual(call.body.session, { node: "lead", id: qaRun.sessions.lead, fork: true });
  await act(boards, { type: "advance", actor: "qa", ticket: "T-3" });
  await finish();
  call = launched();
  assert.deepEqual([call.body.board.actor, call.body.board.ticket, call.body.board.start], ["architect", "T-3", "resumed"]);
  assert.deepEqual(call.body.session, { node: "lead", id: architectRun.sessions.lead, fork: true });
  await act(boards, { type: "approve", actor: "architect", ticket: "T-3" });
  await finish();
  // 9: every child finished, the story goes to its creator, the PM, resumed on the context it last handed it over
  // with: the call that answered viability's questions.
  call = launched();
  assert.deepEqual([call.body.board.actor, call.body.board.ticket, call.body.board.start], ["pm", "T-1", "resumed"]);
  assert.deepEqual(call.body.session, { node: "lead", id: answering.sessions.lead, fork: true });
  assert.match(call.body.message.text, /\nA story you created came back resolved: T-1\./);
  // 10: the story approved cannot be fast-forwarded into the directory's branch: a merge ticket, for the merger, fresh.
  workspaces.fastForwardAnswer = { merged: false, reason: "main has commits that kanban/T-1 does not have." };
  await act(boards, { type: "approve", actor: "pm", ticket: "T-1" });
  const approval = launched().run;
  await finish();
  const merge = (await boards.readState(BOARD)).tickets.find((item) => item.type === "merge");
  assert.equal(merge.parent, "T-1");
  call = launched();
  assert.deepEqual([call.body.board.actor, call.body.board.ticket, call.body.board.start], ["merger", merge.id, "fresh"]);
  const where = workspaces.calls.find((item) => item.name === "mergeFolder" && item.options.ticketId === merge.id);
  assert.deepEqual([where.options.ticketId, where.options.into], [merge.id, "main"]);
  assert.match(call.body.message.text, /into main, which is checked out in this folder/);
  await act(boards, { type: "advance", actor: "merger", ticket: merge.id });
  await finish();
  // The merge resolved goes to its creator, the story's, resumed on the call whose approval created it.
  call = launched();
  assert.deepEqual([call.body.board.actor, call.body.board.ticket, call.body.board.start], ["pm", merge.id, "resumed"]);
  assert.deepEqual(call.body.session, { node: "lead", id: approval.sessions.lead, fork: true });
  assert.match(call.body.message.text, /\nA merge ticket of your story came back resolved/);
  await act(boards, { type: "approve", actor: "pm", ticket: merge.id });
  await finish();
  assert.equal((await ticket(boards, "T-1")).column, "merged");
  assert.ok(workspaces.calls.some((item) => item.name === "close" && item.options.ticketId === merge.id));
  // The PM has nothing open again: a new batch starts fresh.
  call = launched();
  assert.deepEqual([call.body.board.actor, call.body.board.ticket, call.body.board.start], ["pm", null, "fresh"]);
});

test("a team that asks is resumed with the answer (8b) after its creator answered on its own snapshot (8a)", async () => {
  const board = withoutActors("pm", "viability");
  const { boards, runs, settle } = await rig({ board });
  await act(boards, story("Orbits"));
  await move(boards, "T-1", "refinement");
  await settle();
  await act(boards, { type: "create", actor: "architect", working: "T-1", parent: "T-1", ticketType: "development", title: "Step" });
  await act(boards, { type: "advance", actor: "architect", ticket: "T-1" });
  runs.end(runs.last().run.id);
  await settle();
  const developer = runs.last();
  assert.equal(developer.body.board.actor, "developer");
  // ticket_ask: a question on the ticket, and the ticket to its creator.
  await act(boards, { type: "note", actor: "developer", ticket: "T-2", kind: "question", note: "Which units, SI or astronomical?" });
  await act(boards, { type: "ask", actor: "developer", ticket: "T-2", note: "I need the units to go on." });
  runs.end(developer.run.id);
  await settle();
  assert.deepEqual((await ticket(boards, "T-2")).snapshots.developer, { session: developer.run.sessions.lead, run: developer.run.id });
  let call = runs.last();
  assert.deepEqual([call.body.board.actor, call.body.board.start], ["architect", "resumed"]);
  assert.match(call.body.message.text, /Which units, SI or astronomical\?/);
  await act(boards, { type: "reopen", actor: "architect", ticket: "T-2", note: "Astronomical units." });
  runs.end(call.run.id);
  await settle();
  call = runs.last();
  assert.deepEqual([call.body.board.actor, call.body.board.ticket, call.body.board.start], ["developer", "T-2", "resumed"]);
  assert.deepEqual(call.body.session, { node: "lead", id: developer.run.sessions.lead, fork: true });
  assert.match(call.body.message.text, /Astronomical units\./);
  assert.doesNotMatch(call.body.message.text, /Which units/);
});

test("a creator's reviews each start from the same snapshot: three resolved tickets, three branches of one session", async () => {
  const board = withoutActors("pm", "viability");
  const { boards, runs, settle } = await rig({ board });
  await act(boards, story("Docs"));
  await move(boards, "T-1", "refinement");
  await settle();
  for (const title of ["One", "Two", "Three"]) await act(boards, { type: "create", actor: "architect", working: "T-1", parent: "T-1", ticketType: "docs", title });
  await act(boards, { type: "advance", actor: "architect", ticket: "T-1" });
  const grooming = runs.last().run;
  runs.end(grooming.id);
  await settle();
  const reviews = [];
  for (let n = 0; n < 6; n += 1) {
    const call = runs.last();
    if (call.body.board.actor === "writer") await act(boards, { type: "advance", actor: "writer", ticket: call.body.board.ticket });
    else {
      reviews.push(call);
      await act(boards, { type: "approve", actor: "architect", ticket: call.body.board.ticket });
    }
    runs.end(call.run.id);
    await settle();
  }
  assert.deepEqual(reviews.map((call) => call.body.board.ticket), ["T-2", "T-3", "T-4"]);
  for (const call of reviews) {
    assert.deepEqual(call.body.session, { node: "lead", id: grooming.sessions.lead, fork: true });
    assert.equal(call.body.board.start, "resumed");
  }
});

test("a temporary failure waits a minute, then two, and tries the same again, counting no attempt", async () => {
  const clock = fakeClock();
  const { boards, runs, pump, settle } = await rig({ clock, board: definition({ actors: definition().actors.filter((actor) => actor.id !== "pm") }) });
  await act(boards, story("Orbits"));
  await settle();
  const first = runs.last();
  runs.errorAnswer(first.run.id);
  await settle();
  assert.deepEqual(runs.stopped, [first.run.id]);
  assert.equal(runs.launches.length, 1);
  assert.equal((await ticket(boards, "T-1")).attempts, 0);
  let status = pump.status(BOARD);
  assert.deepEqual(status.running, []);
  assert.equal(status.waiting.until, new Date(clock.now() + PUMP_LIMITS.first).toISOString());
  assert.match(status.waiting.reason, /the team's last answer was an error: The provider answered 402: no credit left\./);
  // Kicks before the time launch nothing.
  clock.advance(PUMP_LIMITS.first - 1000);
  await pump.kick(BOARD);
  await settle();
  assert.equal(runs.launches.length, 1);
  clock.advance(1000);
  await settle();
  assert.equal(runs.launches.length, 2);
  assert.deepEqual(runs.last().body.board, first.body.board);
  assert.equal(pump.status(BOARD).waiting, null);
  // A pause after errors is the same; the wait doubles.
  runs.change(runs.last().run.id, "paused", "errors", { status: "paused" });
  await settle();
  status = pump.status(BOARD);
  assert.equal(status.waiting.until, new Date(clock.now() + 2 * PUMP_LIMITS.first).toISOString());
  assert.equal(status.waiting.reason, PUMP_TEXT.pausedAfterErrors);
  clock.advance(2 * PUMP_LIMITS.first);
  await settle();
  assert.equal(runs.launches.length, 3);
  assert.equal((await ticket(boards, "T-1")).attempts, 0);
  // It never waits more than fifteen minutes.
  for (let n = 0; n < 6; n += 1) {
    runs.errorAnswer(runs.last().run.id);
    await settle();
    const wait = Date.parse(pump.status(BOARD).waiting.until) - clock.now();
    assert.ok(wait <= PUMP_LIMITS.most, `${wait}`);
    clock.advance(wait);
    await settle();
  }
  assert.equal(Date.parse(pump.status(BOARD).running[0].since), clock.now());
  // Once it works, the count of failures starts again.
  await act(boards, { type: "advance", actor: "viability", ticket: "T-1" });
  runs.end(runs.last().run.id);
  await settle();
  assert.equal(pump.status(BOARD).running[0].actor, "architect");
  runs.errorAnswer(runs.last().run.id);
  await settle();
  assert.equal(pump.status(BOARD).waiting.until, new Date(clock.now() + PUMP_LIMITS.first).toISOString());
});

test("a run that ends without a verdict counts one attempt, and so does one that waits for a person", async () => {
  const { boards, runs, settle } = await rig({ board: definition({ actors: definition().actors.filter((actor) => actor.id !== "pm") }) });
  await act(boards, story("Orbits"));
  await settle();
  runs.end(runs.last().run.id);
  await settle();
  assert.equal((await ticket(boards, "T-1")).attempts, 1);
  assert.equal(runs.launches.length, 2);
  assert.equal(runs.last().body.board.ticket, "T-1");
  runs.change(runs.last().run.id, "waiting", "approval", { interactions: [] });
  await settle();
  assert.equal(runs.stopped.length, 1);
  assert.equal((await ticket(boards, "T-1")).attempts, 2);
  assert.equal(runs.launches.length, 3);
});

test("the end of a call is its acts: the call recorded, the context saved on what it handed over, an attempt when no verdict counts one", () => {
  const state = { tickets: [{ id: "T-1", column: "in-progress", assignee: "developer", arrival: 3, dependsOn: [], creator: "human", createdIn: null }, { id: "T-2", column: "todo", assignee: null, arrival: 4, dependsOn: [], creator: "developer", createdIn: "r1" }] };
  const running = { run: "r1", ticket: "T-1", arrival: 3, actor: "developer", handed: [] };
  const types = (acts) => acts.map((item) => `${item.action.type}${item.action.type === "snapshot" ? `:${item.action.ticket}` : ""}`);
  const none = endActs(state, running, { verdict: false, session: "s1", start: "fresh", attempt: true });
  assert.deepEqual(types(none), ["call", "snapshot:T-2", "attempt"]);
  assert.deepEqual(none.at(-1), { key: "attempt", action: { type: "attempt", ticket: "T-1", actor: "developer", arrival: 3, run: "r1" } });
  assert.deepEqual(none[0].action, { type: "call", ticket: "T-1", actor: "developer", run: "r1", start: "fresh", cost: null });
  assert.deepEqual(types(endActs(state, running, { verdict: true, session: "s1", start: "resumed", attempt: true })), ["call", "snapshot:T-2", "snapshot:T-1"], "a verdict saves the context on its ticket, and counts no attempt");
  assert.deepEqual(types(endActs(state, running, { verdict: false, session: null, start: "fresh", attempt: false })), ["call"], "a failure for a while saves nothing and counts nothing");
});

test("the wait after a team's temporary failures in a row starts at a minute, doubles each time, and stops at fifteen", () => {
  assert.deepEqual([1, 2, 3, 4, 5, 6, 20].map(waitAfter), [PUMP_LIMITS.first, 2 * PUMP_LIMITS.first, 4 * PUMP_LIMITS.first, 8 * PUMP_LIMITS.first, PUMP_LIMITS.most, PUMP_LIMITS.most, PUMP_LIMITS.most]);
  assert.equal(PUMP_LIMITS.first, 60_000);
  assert.equal(PUMP_LIMITS.most, 15 * 60_000);
});

test("the queue reads every call but those on an arrival the pump tries again", () => {
  const records = [
    { id: "r1", ticket: "T-1", arrival: 1 },
    { id: "r2", ticket: "T-1", arrival: 2 },
    { id: "r3", ticket: "T-2", arrival: 1 },
  ];
  assert.equal(keyOf("T-1", 2), "T-1@2");
  assert.deepEqual(queueRecords(records, [keyOf("T-1", 2)]).map((record) => record.id), ["r1", "r3"]);
  assert.deepEqual(queueRecords(records, []).map((record) => record.id), ["r1", "r2", "r3"]);
});

test("a resumed launch that fell back to a new conversation is stopped and launched again fresh, with the fresh message", async () => {
  const board = definition({ actors: definition().actors.filter((actor) => actor.id !== "pm") });
  const { boards, runs, settle } = await rig({ board });
  await act(boards, story("Orbits"));
  await settle();
  await act(boards, { type: "ask", actor: "viability", ticket: "T-1", note: "No." });
  runs.end(runs.last().run.id);
  await settle();
  // The human created it: nobody reviews it on a team's context. Make a team-created ticket instead.
  await act(boards, { type: "move", actor: "human", ticket: "T-1", column: "refinement", revision: (await ticket(boards, "T-1")).revision });
  await settle();
  await act(boards, { type: "create", actor: "architect", working: "T-1", parent: "T-1", ticketType: "docs", title: "Write it" });
  await act(boards, { type: "advance", actor: "architect", ticket: "T-1" });
  runs.end(runs.last().run.id);
  await settle();
  await act(boards, { type: "advance", actor: "writer", ticket: "T-2" });
  runs.end(runs.last().run.id);
  await settle();
  const resumed = runs.last();
  assert.equal(resumed.body.board.start, "resumed");
  runs.change(resumed.run.id, "fresh", "unavailable", { board: { ...resumed.run.board, start: "fresh" } });
  await settle();
  assert.ok(runs.stopped.includes(resumed.run.id));
  const again = runs.last();
  assert.notEqual(again, resumed);
  assert.deepEqual([again.body.board.ticket, again.body.board.actor, again.body.board.start], ["T-2", "architect", "fresh"]);
  assert.equal(again.body.session, undefined);
  assert.match(again.body.message.text, /Its title and description/);
  assert.equal((await ticket(boards, "T-2")).attempts, 0);
});

test("a ticket's branch fast-forwards into its parent's when it can, else a merge ticket; a cancelled ticket loses its branch", async () => {
  const board = withoutActors("pm", "viability");
  const { boards, runs, workspaces, settle } = await rig({ board });
  workspaces.fastForwardAnswer = null;
  const refused = new Set(["kanban/T-3"]);
  workspaces.fastForward = async (folder, options) => {
    workspaces.calls.push({ name: "fastForward", folder, options });
    return refused.has(options.branch) ? { merged: false, reason: "diverged" } : { merged: true, head: "abc" };
  };
  await act(boards, story("Orbits"));
  await move(boards, "T-1", "refinement");
  await settle();
  for (const title of ["One", "Two", "Three"]) await act(boards, { type: "create", actor: "architect", working: "T-1", parent: "T-1", ticketType: "docs", title });
  await act(boards, { type: "advance", actor: "architect", ticket: "T-1" });
  runs.end(runs.last().run.id);
  await settle();
  // The third is cancelled by the person before anyone takes it: its branch goes with it.
  await act(boards, { type: "cancel", actor: "human", ticket: "T-4", revision: (await ticket(boards, "T-4")).revision });
  await settle();
  const closed = workspaces.calls.find((item) => item.name === "close" && item.options.ticketId === "T-4");
  assert.equal(closed.options.keepBranch, false);
  // The writer advances its tasks and the architect approves them, in whatever order the queue gives.
  for (let n = 0; n < 4; n += 1) {
    const { body, run } = runs.last();
    await act(boards, { type: body.board.actor === "writer" ? "advance" : "approve", actor: body.board.actor, ticket: body.board.ticket });
    runs.end(run.id);
    await settle();
  }
  assert.equal((await ticket(boards, "T-2")).column, "merged");
  assert.ok(workspaces.calls.some((item) => item.name === "close" && item.options.ticketId === "T-2" && item.options.keepBranch === true));
  // T-3 could not be fast-forwarded: a merge ticket under it, which the merger takes next.
  assert.equal((await ticket(boards, "T-3")).column, "done");
  const merge = (await boards.readState(BOARD)).tickets.find((item) => item.type === "merge" && item.parent === "T-3");
  assert.ok(merge);
  assert.deepEqual([runs.last().body.board.actor, runs.last().body.board.ticket], ["merger", merge.id]);
  const where = workspaces.calls.find((item) => item.name === "mergeFolder" && item.options.ticketId === merge.id);
  assert.deepEqual([where.options.ticketId, where.options.into], [merge.id, "kanban/T-1"]);
});

test("a new pump on the same home picks the board up: the run that ended while it was down, and a wait", async () => {
  const clock = fakeClock();
  const board = definition({ actors: definition().actors.filter((actor) => actor.id !== "pm") });
  const pumpRef = { pump: null };
  const first = await rig({ board, clock, pumpRef });
  await act(first.boards, story("Orbits"));
  await first.settle();
  const launched = first.runs.last();
  first.pump.stop();
  // The run ends with no verdict while no pump listens.
  first.runs.end(launched.run.id);
  const second = await rig({ board, clock, runs: first.runs, workspaces: first.workspaces, pumpRef });
  assert.equal((await ticket(second.boards, "T-1")).attempts, 1);
  assert.equal(first.runs.launches.length, 2);
  assert.equal(second.pump.status(BOARD).running[0].run, first.runs.last().run.id);
  // A temporary failure, then a restart: the wait is kept, and the call comes at its time.
  second.runs.errorAnswer(first.runs.last().run.id);
  await second.settle();
  const until = second.pump.status(BOARD).waiting.until;
  second.pump.stop();
  const third = await rig({ board, clock, runs: first.runs, workspaces: first.workspaces, pumpRef });
  assert.equal(third.pump.status(BOARD).waiting.until, until);
  assert.equal(first.runs.launches.length, 2);
  clock.advance(PUMP_LIMITS.first);
  await third.settle();
  assert.equal(first.runs.launches.length, 3);
  assert.equal(first.runs.last().body.board.ticket, "T-1");
  // A run in progress that a restart finds waiting on an error answer is judged as if it had heard it.
  third.pump.stop();
  first.runs.errorAnswer(first.runs.last().run.id);
  const fourth = await rig({ board, clock, runs: first.runs, workspaces: first.workspaces, pumpRef });
  assert.ok(fourth.pump.status(BOARD).waiting);
  assert.equal((await ticket(fourth.boards, "T-1")).attempts, 1);
});

// A folder with files that is not a repository is a question (the workspaces' `ask: "make"`): the board pauses with the
// sentence, the question, and the folder, so that the status line offers to make it one; once it is made, Start goes on.
test("a directory that holds files and is no repository pauses the board with the question to make it one", async () => {
  const workspaces = fakeWorkspaces();
  const refusal = "/project holds files and is not a git repository. Make it one, or choose another folder.";
  workspaces.prepareAnswer = { refusal, ask: "make" };
  const { boards, runs, pump, settle } = await rig({ board: withoutActors("pm"), workspaces });
  await act(boards, story("Orbits"));
  await settle();
  assert.equal(runs.launches.length, 0);
  assert.deepEqual(pump.status(BOARD).problem, { message: refusal, ask: "make", folder: "/project" });
  assert.equal(pump.status(BOARD).paused, true);
  workspaces.prepareAnswer = { base: "main", created: ["AGENTS.md"], initialized: true, note: null };
  await boards.resume(BOARD);
  await settle();
  assert.equal(pump.status(BOARD).problem, null);
  assert.equal(runs.launches.length, 1);
});

test("a paused board launches nothing until it is resumed; a directory refused pauses it with the sentence", async () => {
  const workspaces = fakeWorkspaces();
  workspaces.prepareAnswer = { refusal: "/project holds files and is not a git repository." };
  const board = definition({ actors: definition().actors.filter((actor) => actor.id !== "pm") });
  const { boards, runs, pump, settle } = await rig({ board, workspaces });
  await act(boards, story("Orbits"));
  await settle();
  assert.equal(runs.launches.length, 0);
  let status = pump.status(BOARD);
  assert.equal(status.paused, true);
  assert.equal(status.problem, "/project holds files and is not a git repository.");
  await boards.resume(BOARD);
  await settle();
  assert.equal(pump.status(BOARD).paused, true, "refused again");
  workspaces.prepareAnswer = { base: "main", created: ["AGENTS.md"], initialized: true, note: null };
  await boards.resume(BOARD);
  await settle();
  status = pump.status(BOARD);
  assert.equal(status.problem, null);
  assert.equal(runs.launches.length, 1);
  assert.deepEqual(workspaces.calls.filter((call) => call.name === "prepare").at(-1).options.rules, [{ path: "AGENTS.md", text: "rules" }]);
  // Paused by the person: the run goes on, but nothing new is launched.
  await boards.pause(BOARD);
  await act(boards, story("Second"));
  runs.end(runs.last().run.id);
  await settle();
  assert.equal(runs.launches.length, 1);
  await boards.resume(BOARD);
  await settle();
  assert.equal(runs.launches.length, 2);
});

test("a board whose directory is not an absolute path launches nothing, touches no folder, and says so", async () => {
  const board = definition({ source: { folder: "projects/galaxy", setup: "" } });
  const { boards, runs, workspaces, pump, settle } = await rig({ board });
  await act(boards, story("Orbits"));
  await settle();
  assert.equal(runs.launches.length, 0);
  assert.deepEqual(workspaces.calls, []);
  assert.equal(pump.status(BOARD, board).problem, PUMP_TEXT.notAbsolute("projects/galaxy"));
});

test("a board with no directory launches nothing and says so", async () => {
  const board = definition({ source: { folder: "", setup: "" } });
  const { boards, runs, pump, settle } = await rig({ board });
  await act(boards, story("Orbits"));
  await settle();
  assert.equal(runs.launches.length, 0);
  assert.equal(pump.status(BOARD, board).problem, PUMP_TEXT.noFolder);
  assert.equal(pump.status(BOARD, definition()).problem, null);
});

test("the tickets' route carries the pump's status, and a board with a run in progress is not deleted", async () => {
  const board = definition({ actors: definition().actors.filter((actor) => actor.id !== "pm") });
  const { boards, runs, settle } = await rig({ board });
  await act(boards, story("Orbits"));
  await settle();
  const server = createServer(async (req, res) => {
    if (!(await boards(req, res, new URL(req.url, "http://x").pathname))) json(res, 404, {});
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const answer = await (await fetch(`${base}/api/boards/${BOARD}/tickets`)).json();
    assert.equal(answer.pump.running[0].ticket, "T-1");
    assert.equal(answer.pump.running[0].actor, "viability");
    const again = await (await fetch(`${base}/api/boards/${BOARD}/tickets?signature=${answer.signature}`)).json();
    assert.equal(again.unchanged, true);
    const deleted = await fetch(`${base}/api/boards/${BOARD}`, { method: "DELETE" });
    assert.equal(deleted.status, 409);
    assert.equal((await deleted.json()).error, PUMP_TEXT.running("Galaxy"));
    runs.end(runs.last().run.id);
    await settle();
    // The run ended: the status changed, so the signature did.
    const after = await (await fetch(`${base}/api/boards/${BOARD}/tickets?signature=${answer.signature}`)).json();
    assert.equal(after.unchanged, undefined);
  } finally {
    await new Promise((done) => server.close(done));
  }
});

test("the rules a project is given are read from the template's folder, each with its path", async () => {
  const folder = join(home, "rules");
  await mkdir(join(folder, "docs"), { recursive: true });
  await writeFile(join(folder, "AGENTS.md"), "# Rules\n");
  await writeFile(join(folder, "docs", "DEVELOPMENT.md"), "# How\n");
  assert.deepEqual(await readRulesTemplate(folder), [{ path: "AGENTS.md", text: "# Rules\n" }, { path: "docs/DEVELOPMENT.md", text: "# How\n" }]);
  assert.deepEqual(await readRulesTemplate(join(home, "none")), []);
});

test("a reset forgets every board: no run, no wait, no problem", async () => {
  const clock = fakeClock();
  const { boards, runs, pump, settle } = await rig({ clock, board: withoutActors("pm") });
  await act(boards, story("Orbits"));
  await settle();
  runs.errorAnswer(runs.last().run.id);
  await settle();
  assert.ok(pump.status(BOARD).waiting);
  pump.reset();
  await rm(join(home, "boards"), { recursive: true, force: true });
  assert.deepEqual(pump.status(BOARD), { running: [], waiting: null, paused: false, problem: null, blocked: [], setup: [] });
  clock.advance(PUMP_LIMITS.most);
  await settle();
  assert.equal(runs.launches.length, 1);
});

/** Drive the board's runs: `decide(call)` answers the action the team takes (null for none), until `until()` holds. */
async function drive({ boards, runs, settle }, decide, until, most = 30) {
  for (let n = 0; n < most && !(await until()); n += 1) {
    const call = runs.last();
    const action = await decide(call.body.board);
    if (action) await act(boards, { ...action, actor: call.body.board.actor });
    runs.end(call.run.id);
    await settle();
  }
  assert.ok(await until(), "the board never got there");
}

/** Workspaces that hold a branch where a worktree has it checked out, as git does (board-workspaces.mjs). */
function holdingWorkspaces({ diverged = new Set() } = {}) {
  const spaces = fakeWorkspaces();
  const held = new Map();
  spaces.held = held;
  spaces.open = async (folder, options) => {
    spaces.calls.push({ name: "open", folder, options: structuredClone(options) });
    const branch = options.ticket.branch ?? `kanban/${options.ticket.id}`;
    const path = spaces.workFolder(options.boardId, options.ticket.id);
    held.set(branch, path);
    return { branch, folder: path };
  };
  spaces.close = async (folder, options) => {
    spaces.calls.push({ name: "close", folder, options: structuredClone(options) });
    for (const [branch, path] of held) if (path === spaces.workFolder(options.boardId, options.ticketId)) held.delete(branch);
    return { removed: true };
  };
  spaces.fastForward = async (folder, options) => {
    spaces.calls.push({ name: "fastForward", folder, options: structuredClone(options) });
    if (diverged.has(options.branch)) return { merged: false, reason: `${options.into} has commits that ${options.branch} does not have.` };
    if (held.has(options.into) && !options.allowWorktree) return { merged: false, reason: `${options.into} is checked out in ${held.get(options.into)}, a board's work folder where a run may be at work.` };
    return { merged: true, head: "abc" };
  };
  spaces.mergeFolder = async (folder, options) => {
    spaces.calls.push({ name: "mergeFolder", folder, options: structuredClone(options) });
    const holder = held.get(options.into);
    if (!holder) {
      const made = spaces.workFolder(options.boardId, options.ticketId);
      held.set(options.into, made);
      return { folder: made, branch: options.into, worktree: true, made: true };
    }
    if (holder === spaces.workFolder(options.boardId, options.ticketId)) return { folder: holder, branch: options.into, worktree: true };
    if (holder === options.holder) return { folder: holder, branch: options.into, worktree: true };
    return { error: `${options.into} is checked out in ${holder}, where other work is under way; the merge waits until that work is closed.` };
  };
  return spaces;
}

/** A story T-1 groomed by the architect into one development task T-2, which the developer is now given. */
async function groomed(rigged) {
  const { boards, runs, settle } = rigged;
  await act(boards, story("Orbits"));
  await move(boards, "T-1", "refinement");
  await settle();
  await act(boards, { type: "create", actor: "architect", working: "T-1", parent: "T-1", ticketType: "development", title: "Step" });
  await act(boards, { type: "advance", actor: "architect", ticket: "T-1" });
  runs.end(runs.last().run.id);
  await settle();
  assert.deepEqual([runs.last().body.board.actor, runs.last().body.board.ticket], ["developer", "T-2"]);
}

test("a merge the pump did not hear, because it was stopped, is done when a new pump picks the board up", async () => {
  const pumpRef = { pump: null };
  const board = withoutActors("pm", "viability");
  const first = await rig({ board, pumpRef });
  const { boards, runs } = first;
  await act(boards, story("Docs"));
  await move(boards, "T-1", "refinement");
  await first.settle();
  await act(boards, { type: "create", actor: "architect", working: "T-1", parent: "T-1", ticketType: "docs", title: "One" });
  await act(boards, { type: "advance", actor: "architect", ticket: "T-1" });
  runs.end(runs.last().run.id);
  await first.settle();
  await act(boards, { type: "advance", actor: "writer", ticket: "T-2" });
  runs.end(runs.last().run.id);
  await first.settle();
  assert.deepEqual([runs.last().body.board.actor, runs.last().body.board.ticket], ["architect", "T-2"]);
  // The approval puts T-2 in Done and asks for its merge, but no pump hears it.
  first.pump.stop();
  await act(boards, { type: "approve", actor: "architect", ticket: "T-2" });
  runs.end(runs.last().run.id);
  assert.equal((await ticket(boards, "T-2")).column, "done");
  const second = await rig({ board, runs, workspaces: first.workspaces, pumpRef });
  const forward = second.workspaces.calls.filter((call) => call.name === "fastForward");
  assert.deepEqual(forward.map((call) => [call.options.branch, call.options.into]), [["kanban/T-2", "kanban/T-1"]]);
  assert.equal((await ticket(second.boards, "T-2")).column, "merged");
});

test("a merge asked while the board's directory had a problem is done once the board is resumed", async () => {
  const board = withoutActors("pm", "viability");
  const workspaces = fakeWorkspaces();
  const rigged = await rig({ board, workspaces });
  const { boards, runs, settle } = rigged;
  await act(boards, story("Docs"));
  await move(boards, "T-1", "refinement");
  await settle();
  await act(boards, { type: "create", actor: "architect", working: "T-1", parent: "T-1", ticketType: "docs", title: "One" });
  await act(boards, { type: "advance", actor: "architect", ticket: "T-1" });
  runs.end(runs.last().run.id);
  await settle();
  await act(boards, { type: "advance", actor: "writer", ticket: "T-2" });
  runs.end(runs.last().run.id);
  await settle();
  // The directory is refused when the approval asks for the merge: the board is paused, and nothing is merged.
  const prepare = workspaces.prepare;
  let refuse = true;
  workspaces.prepare = async (folder, options) => (refuse ? { refusal: "The directory went away." } : prepare(folder, options));
  const pump = rigged.pump;
  await act(boards, { type: "approve", actor: "architect", ticket: "T-2" });
  // Its prepared directory is forgotten, as a new directory would be.
  pump.reset();
  runs.end(runs.last().run.id);
  await settle();
  await act(boards, { type: "move", actor: "human", ticket: "T-1", column: "in-progress", revision: (await ticket(boards, "T-1")).revision }).catch(() => {});
  await settle();
  refuse = false;
  await boards.resume(BOARD);
  await settle();
  assert.equal((await ticket(boards, "T-2")).column, "merged");
});

test("a sub-task of a task merges into its parent's worktree when no run is at work there, without pausing the board", async () => {
  const workspaces = holdingWorkspaces();
  const rigged = await rig({ board: withoutActors("pm", "viability"), workspaces });
  const { boards, pump } = rigged;
  await groomed(rigged);
  const merged = async () => (await ticket(boards, "T-3"))?.column === "merged";
  await drive(rigged, async ({ actor, ticket: id }) => {
    if (actor === "developer" && id === "T-2") {
      // The developer splits its task once, and gives no verdict on it until its sub-task is merged.
      if (!(await ticket(boards, "T-3"))) return { type: "create", working: "T-2", parent: "T-2", ticketType: "development", title: "Half a step" };
      return null;
    }
    if (actor === "developer" && id === "T-3") return (await ticket(boards, "T-3")).creator === "developer" && ["resolved", "feedback"].includes((await ticket(boards, "T-3")).column) ? { type: "approve", ticket: id } : { type: "advance", ticket: id };
    if (actor === "reviewer") return { type: "advance", ticket: id };
    return null;
  }, merged);
  const forward = workspaces.calls.find((call) => call.name === "fastForward" && call.options.branch === "kanban/T-3");
  assert.deepEqual([forward.options.into, forward.options.allowWorktree], ["kanban/T-2", true]);
  assert.equal(pump.status(BOARD).paused, false);
  assert.equal(pump.status(BOARD).problem, null);
});

test("a sub-task that cannot be fast-forwarded gets a merge ticket that the merger works in its parent's worktree", async () => {
  const workspaces = holdingWorkspaces({ diverged: new Set(["kanban/T-3"]) });
  const rigged = await rig({ board: withoutActors("pm", "viability"), workspaces });
  const { boards, runs, pump } = rigged;
  await groomed(rigged);
  const mergeTicket = async () => (await boards.readState(BOARD)).tickets.find((item) => item.type === "merge" && item.parent === "T-3");
  await drive(rigged, async ({ actor, ticket: id }) => {
    if (actor === "developer" && id === "T-2") return (await ticket(boards, "T-3")) ? null : { type: "create", working: "T-2", parent: "T-2", ticketType: "development", title: "Half a step" };
    if (actor === "developer" && id === "T-3") return ["resolved", "feedback"].includes((await ticket(boards, "T-3")).column) ? { type: "approve", ticket: id } : { type: "advance", ticket: id };
    if (actor === "reviewer") return { type: "advance", ticket: id };
    return null;
  }, async () => Boolean(await mergeTicket()) && runs.last().body.board.actor === "merger");
  const merge = await mergeTicket();
  assert.equal(runs.last().body.board.ticket, merge.id);
  assert.equal(runs.last().body.environment.folder, workspaces.workFolder(BOARD, "T-2"));
  assert.equal(pump.status(BOARD).paused, false);
});

test("a call tried again after no verdict is told what an earlier call on the ticket already created", async () => {
  const rigged = await rig({ board: withoutActors("pm", "viability") });
  const { boards, runs, settle } = rigged;
  await act(boards, story("Orbits"));
  await move(boards, "T-1", "refinement");
  await settle();
  await act(boards, { type: "create", actor: "architect", working: "T-1", parent: "T-1", ticketType: "development", title: "Gravity step" });
  await act(boards, { type: "create", actor: "architect", working: "T-1", parent: "T-1", ticketType: "qa", title: "Test the orbits" });
  runs.end(runs.last().run.id);
  await settle();
  // The tasks it created come first by arrival; their teams end without a verdict too, until T-1 is offered again.
  await drive(rigged, async () => null, async () => runs.last().body.board.actor === "architect");
  const again = runs.last();
  assert.deepEqual([again.body.board.actor, again.body.board.ticket, again.body.board.start], ["architect", "T-1", "fresh"]);
  assert.match(again.body.message.text, /An earlier call on T-1/);
  assert.match(again.body.message.text, /T-2, development, in To do: Gravity step/);
  assert.match(again.body.message.text, /T-3, qa, in To do: Test the orbits/);
  // A temporary failure is told the same, once the architect's wait is over; the others' calls go on meanwhile.
  runs.errorAnswer(again.run.id);
  await settle();
  rigged.clock.advance(PUMP_LIMITS.first);
  await settle();
  await drive(rigged, async () => null, async () => runs.last().body.board.actor === "architect" && runs.last() !== again);
  assert.match(runs.last().body.message.text, /T-2, development, in To do: Gravity step/);
});

test("a board is not deleted while a launch is being prepared: the pass ends first, and its run refuses the deletion", async () => {
  const workspaces = fakeWorkspaces();
  const rigged = await rig({ board: withoutActors("pm", "viability"), workspaces });
  const { boards, runs, settle } = rigged;
  await act(boards, story("Orbits"));
  await move(boards, "T-1", "refinement");
  await settle();
  await act(boards, { type: "create", actor: "architect", working: "T-1", parent: "T-1", ticketType: "development", title: "Step" });
  await act(boards, { type: "advance", actor: "architect", ticket: "T-1" });
  // The developer's worktree takes a while to open.
  let release;
  const slow = new Promise((done) => (release = done));
  let opened;
  const opening = new Promise((done) => (opened = done));
  const open = workspaces.open;
  workspaces.open = async (folder, options) => {
    opened();
    await slow;
    return open(folder, options);
  };
  runs.end(runs.last().run.id);
  // The launch is being prepared once the pass has asked for the worktree, however busy the machine is.
  await opening;
  let received;
  const asked = new Promise((done) => (received = done));
  const server = createServer(async (req, res) => {
    received();
    if (!(await boards(req, res, new URL(req.url, "http://x").pathname))) json(res, 404, {});
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  try {
    const deleting = fetch(`http://127.0.0.1:${server.address().port}/api/boards/${BOARD}`, { method: "DELETE" });
    // The deletion has reached the server, and waits for the pass, before the worktree opens.
    await asked;
    await new Promise((done) => setTimeout(done, 20));
    release();
    const deleted = await deleting;
    assert.equal(deleted.status, 409);
    assert.equal((await deleted.json()).error, PUMP_TEXT.running("Galaxy"));
    await settle();
    assert.equal(workspaces.calls.filter((call) => call.name === "sweep").length, 0);
    assert.deepEqual([runs.last().body.board.actor, runs.last().body.board.ticket], ["developer", "T-2"]);
  } finally {
    await new Promise((done) => server.close(done));
  }
});

test("a board deleted with no run sweeps its worktrees", async () => {
  const workspaces = fakeWorkspaces();
  const { boards, runs, settle } = await rig({ board: withoutActors("pm", "viability"), workspaces });
  await act(boards, story("Orbits"));
  await settle();
  assert.equal(runs.launches.length, 0);
  const server = createServer(async (req, res) => {
    if (!(await boards(req, res, new URL(req.url, "http://x").pathname))) json(res, 404, {});
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  try {
    const deleted = await fetch(`http://127.0.0.1:${server.address().port}/api/boards/${BOARD}`, { method: "DELETE" });
    assert.equal(deleted.status, 200);
  } finally {
    await new Promise((done) => server.close(done));
  }
  const sweep = workspaces.calls.find((call) => call.name === "sweep");
  assert.deepEqual([sweep.folder, sweep.options.boardId], ["/project", BOARD]);
});

test("a place git could not make is tried again after a short wait, and the board is not paused", async () => {
  const clock = fakeClock();
  const workspaces = fakeWorkspaces();
  const rigged = await rig({ board: withoutActors("pm", "viability"), workspaces, clock });
  const { boards, runs, pump, settle } = rigged;
  const open = workspaces.open;
  let failing = true;
  workspaces.open = async (folder, options) => (failing ? { error: "git: Unable to create '.git/index.lock': File exists." } : open(folder, options));
  await act(boards, story("Orbits"));
  await move(boards, "T-1", "refinement");
  await settle();
  await act(boards, { type: "create", actor: "architect", working: "T-1", parent: "T-1", ticketType: "development", title: "Step" });
  await act(boards, { type: "advance", actor: "architect", ticket: "T-1" });
  runs.end(runs.last().run.id);
  await settle();
  assert.equal(runs.launches.length, 1);
  const status = pump.status(BOARD);
  assert.equal(status.paused, false);
  assert.match(status.blocked[0].reason, /index\.lock/);
  failing = false;
  clock.advance(PUMP_LIMITS.blocked);
  await settle();
  assert.deepEqual([runs.last().body.board.actor, runs.last().body.board.ticket], ["developer", "T-2"]);
});

test("an exception while preparing a launch is a wait the status shows, then the same is tried again", async () => {
  const clock = fakeClock();
  const runs = fakeRuns(clock);
  const launch = runs.launch;
  let failing = true;
  runs.launch = async (body) => {
    if (failing) throw new Error("The runs file could not be written.");
    return launch(body);
  };
  const { boards, pump, settle } = await rig({ board: withoutActors("pm"), runs, clock });
  await act(boards, story("Orbits"));
  await settle();
  assert.match(pump.status(BOARD).waiting.reason, /The runs file could not be written\./);
  failing = false;
  clock.advance(PUMP_LIMITS.first);
  await settle();
  assert.equal(runs.launches.length, 1);
});

test("a launch refused, or a team with no workflow, pauses the board with the sentence", async () => {
  const runs = fakeRuns(fakeClock());
  runs.launch = async () => ({ status: 409, error: "Viability has agents without a model (Judge). Choose the model they run on." });
  const first = await rig({ board: withoutActors("pm"), runs });
  await act(first.boards, story("Orbits"));
  await first.settle();
  let status = first.pump.status(BOARD);
  assert.equal(status.paused, true);
  assert.equal(status.problem, PUMP_TEXT.launchRefused("Viability", "Viability has agents without a model (Judge). Choose the model they run on."));
  first.pump.stop();
  // A board's definition cannot name a team without a workflow; one read so (a predefined board's team left without
  // one) pauses the board the same way.
  home = join(root, `home-${++count}`);
  await mkdir(home, { recursive: true });
  const second = await rig({ board: withoutActors("pm"), start: false });
  const readBoard = second.boards.readBoard;
  second.boards.readBoard = async (id) => {
    const value = await readBoard(id);
    return value && { ...value, actors: value.actors.map((actor) => (actor.id === "viability" ? { ...actor, workflowId: null } : actor)) };
  };
  await second.pump.start();
  await act(second.boards, story("Orbits"));
  await second.settle();
  status = second.pump.status(BOARD);
  assert.equal(status.paused, true);
  assert.equal(status.problem, PUMP_TEXT.noWorkflow("Viability"));
  assert.equal(second.runs.launches.length, 0);
});

test("a stop that fails is tried again", async () => {
  const clock = fakeClock();
  const runs = fakeRuns(clock);
  const stop = runs.stop;
  let failing = true;
  runs.stop = async (id) => {
    if (failing) return { error: "The run could not be stopped." };
    return stop(id);
  };
  const { boards, pump, settle } = await rig({ board: withoutActors("pm"), runs, clock });
  await act(boards, story("Orbits"));
  await settle();
  runs.errorAnswer(runs.last().run.id);
  await settle();
  assert.equal(pump.status(BOARD).running[0].ticket, "T-1");
  failing = false;
  clock.advance(PUMP_LIMITS.first);
  await settle();
  assert.deepEqual(runs.stopped, [runs.launches[0].run.id]);
  assert.ok(pump.status(BOARD).waiting);
});

test("a run in progress that the pump had not written down is picked up after a restart", async () => {
  const pumpRef = { pump: null };
  const board = withoutActors("pm");
  const first = await rig({ board, pumpRef });
  await act(first.boards, story("Orbits"));
  await first.settle();
  first.pump.stop();
  await rm(join(home, "boards", BOARD, "pump.json"), { force: true });
  const second = await rig({ board, runs: first.runs, workspaces: first.workspaces, pumpRef });
  assert.equal(second.pump.status(BOARD).running[0].run, first.runs.last().run.id);
  assert.equal(first.runs.launches.length, 1);
  await act(second.boards, { type: "advance", actor: "viability", ticket: "T-1" });
  first.runs.end(first.runs.last().run.id);
  await second.settle();
  assert.equal(first.runs.launches.length, 2);
  assert.equal((await second.boards.readTicket(BOARD, "T-1")).calls.length, 1);
});

test("a board whose directory is not an absolute path runs no git for a merge", async () => {
  const board = definition({ source: { folder: "relative/project", setup: "" } });
  const { boards, workspaces, settle } = await rig({ board });
  await act(boards, story("Orbits"));
  await act(boards, { type: "branch", ticket: "T-1", branch: "kanban/T-1" });
  await move(boards, "T-1", "done");
  await settle();
  assert.deepEqual(workspaces.calls, []);
});

test("an idle run that creates nothing is counted, and the idle team is woken again", async () => {
  const { boards, runs, settle } = await rig();
  assert.deepEqual([runs.last().body.board.actor, runs.last().body.board.ticket], ["pm", null]);
  runs.end(runs.last().run.id);
  await settle();
  assert.equal((await boards.readState(BOARD)).idle.pm, 1);
  assert.equal(runs.launches.length, 2);
  assert.deepEqual([runs.last().body.board.actor, runs.last().body.board.ticket], ["pm", null]);
});

test("a call recorded before a stop of the server is not recorded again when a new pump finishes the run", async () => {
  const pumpRef = { pump: null };
  const board = withoutActors("pm");
  const first = await rig({ board, pumpRef });
  await act(first.boards, story("Orbits"));
  await first.settle();
  // The server stops right after the call is recorded: the attempt and the rest are never done.
  const realAct = first.boards.act;
  first.boards.act = async (id, action) => {
    if (action.type === "attempt") throw new Error("stopped");
    return realAct(id, action);
  };
  first.runs.end(first.runs.last().run.id);
  await first.settle();
  first.pump.stop();
  first.boards.act = realAct;
  assert.equal((await first.boards.readTicket(BOARD, "T-1")).calls.length, 1);
  const second = await rig({ board, runs: first.runs, workspaces: first.workspaces, pumpRef });
  assert.equal((await second.boards.readTicket(BOARD, "T-1")).calls.length, 1);
  assert.equal((await ticket(second.boards, "T-1")).attempts, 1);
});

test("a snapshot whose run record is gone still resumes the session, on the workflow's first harness", async () => {
  const runs = fakeRuns(fakeClock());
  runs.readWorkflow = async (id) => ({ id, nodes: [{ id: "start", kind: "user" }, { id: "lead", kind: "harness" }] });
  const rigged = await rig({ board: withoutActors("pm", "viability"), runs });
  const { boards, settle } = rigged;
  await act(boards, story("Docs"));
  await move(boards, "T-1", "refinement");
  await settle();
  await act(boards, { type: "create", actor: "architect", working: "T-1", parent: "T-1", ticketType: "docs", title: "One" });
  await act(boards, { type: "advance", actor: "architect", ticket: "T-1" });
  const grooming = runs.last().run;
  runs.end(grooming.id);
  await settle();
  runs.forget(grooming.id);
  await act(boards, { type: "advance", actor: "writer", ticket: "T-2" });
  runs.end(runs.last().run.id);
  await settle();
  const call = runs.last();
  assert.deepEqual([call.body.board.actor, call.body.board.start], ["architect", "resumed"]);
  assert.deepEqual(call.body.session, { node: "lead", id: grooming.sessions.lead, fork: true });
});

test("a reset waits for a pass in flight, and what that pass would have done is dropped", async () => {
  const workspaces = fakeWorkspaces();
  const rigged = await rig({ board: withoutActors("pm", "viability"), workspaces });
  const { boards, runs, pump, settle } = rigged;
  await act(boards, story("Orbits"));
  await move(boards, "T-1", "refinement");
  await settle();
  await act(boards, { type: "create", actor: "architect", working: "T-1", parent: "T-1", ticketType: "development", title: "Step" });
  await act(boards, { type: "advance", actor: "architect", ticket: "T-1" });
  let release;
  const slow = new Promise((done) => (release = done));
  let entered;
  const inPass = new Promise((done) => (entered = done));
  const open = workspaces.open;
  workspaces.open = async (folder, options) => {
    entered();
    await slow;
    return open(folder, options);
  };
  runs.end(runs.last().run.id);
  await inPass;
  let reset = false;
  const resetting = pump.reset().then(() => (reset = true));
  await new Promise((done) => setTimeout(done, 20));
  assert.equal(reset, false, "the reset waits for the pass");
  release();
  await resetting;
  await settle();
  assert.equal(runs.launches.length, 1);
  assert.deepEqual(pump.status(BOARD), { running: [], waiting: null, paused: false, problem: null, blocked: [], setup: [] });
});

test("a fast-forward the person's uncommitted changes hold is said on the ticket and in the status, makes no merge ticket, and is tried at the next look", async () => {
  const { boards, workspaces, pump, settle } = await rig({ board: withoutActors("pm", "viability") });
  const dirty = { merged: false, reason: "/project has uncommitted changes to app.txt that the merge of kanban/T-1 would touch; commit or discard them, and the merge is tried again.", dirty: true };
  workspaces.fastForwardAnswer = dirty;
  await act(boards, story("Orbits"));
  await act(boards, { type: "branch", ticket: "T-1", branch: "kanban/T-1" });
  await move(boards, "T-1", "resolved");
  await act(boards, { type: "approve", actor: "human", ticket: "T-1" });
  await settle();
  assert.equal((await ticket(boards, "T-1")).column, "done");
  assert.ok(!(await boards.readState(BOARD)).tickets.some((item) => item.type === "merge"), "no merge ticket for the person's own changes");
  const held = (await boards.readTicket(BOARD, "T-1")).notes.filter((note) => note.kind === "system");
  assert.deepEqual(held.map((note) => note.text), [PUMP_TEXT.mergeHeld(dirty.reason)]);
  assert.equal(pump.status(BOARD).problem, PUMP_TEXT.mergeHeldStatus("T-1", dirty.reason));
  assert.equal(pump.status(BOARD).paused, false, "the board is not paused for it");
  // Looked at again with the changes still there: tried, and said once.
  const tried = () => workspaces.calls.filter((item) => item.name === "fastForward").length;
  const before = tried();
  pump.kick(BOARD);
  await settle();
  assert.equal(tried(), before + 1);
  assert.equal((await boards.readTicket(BOARD, "T-1")).notes.filter((note) => note.kind === "system").length, 1);
  // Once the person committed them, the next look merges it, and the status forgets it.
  workspaces.fastForwardAnswer = null;
  pump.kick(BOARD);
  await settle();
  assert.equal((await ticket(boards, "T-1")).column, "merged");
  assert.equal(pump.status(BOARD).problem, null);
});

test("a held merge is tried again by itself a minute later, with no event on the board", async () => {
  const clock = fakeClock();
  const { boards, workspaces, pump, settle } = await rig({ clock, board: withoutActors("pm", "viability") });
  workspaces.fastForwardAnswer = { merged: false, reason: "/project has uncommitted changes to app.txt.", dirty: true };
  await act(boards, story("Orbits"));
  await act(boards, { type: "branch", ticket: "T-1", branch: "kanban/T-1" });
  await move(boards, "T-1", "resolved");
  await act(boards, { type: "approve", actor: "human", ticket: "T-1" });
  await settle();
  const tried = () => workspaces.calls.filter((item) => item.name === "fastForward").length;
  const before = tried();
  workspaces.fastForwardAnswer = null;
  clock.advance(PUMP_LIMITS.first - 1000);
  await settle();
  assert.equal(tried(), before, "not before the minute");
  clock.advance(1000);
  await settle();
  assert.equal(tried(), before + 1);
  assert.equal((await ticket(boards, "T-1")).column, "merged");
  assert.equal(pump.status(BOARD).problem, null);
  // Nothing held: no timer keeps trying.
  clock.advance(10 * PUMP_LIMITS.first);
  await settle();
  assert.equal(tried(), before + 1);
});

test("a held merge whose ticket is no longer owed one is forgotten: its status problem goes with it", async () => {
  const { boards, workspaces, pump, settle } = await rig({ board: withoutActors("pm", "viability") });
  const reason = "/project has uncommitted changes to app.txt.";
  workspaces.fastForwardAnswer = { merged: false, reason, dirty: true };
  await act(boards, story("Orbits"));
  await act(boards, { type: "branch", ticket: "T-1", branch: "kanban/T-1" });
  await move(boards, "T-1", "resolved");
  await act(boards, { type: "approve", actor: "human", ticket: "T-1" });
  await settle();
  assert.equal(pump.status(BOARD).problem, PUMP_TEXT.mergeHeldStatus("T-1", reason));
  await move(boards, "T-1", "resolved");
  pump.kick(BOARD);
  await settle();
  assert.equal((await ticket(boards, "T-1")).column, "resolved");
  assert.equal(pump.status(BOARD).problem, null);
});

test("at start the sweep keeps as open a ticket in Done whose merge is still owed, so its leftovers are not committed onto its approved branch", async () => {
  const board = withoutActors("pm", "viability");
  const pumpRef = { pump: null };
  const first = await rig({ board, pumpRef });
  first.workspaces.fastForwardAnswer = { merged: false, reason: "/project has uncommitted changes to app.txt.", dirty: true };
  await act(first.boards, story("Orbits"));
  await act(first.boards, { type: "branch", ticket: "T-1", branch: "kanban/T-1" });
  await move(first.boards, "T-1", "resolved");
  await act(first.boards, { type: "approve", actor: "human", ticket: "T-1" });
  await first.settle();
  assert.equal((await ticket(first.boards, "T-1")).column, "done");
  await first.pump.stop();
  const second = await rig({ board, runs: first.runs, workspaces: first.workspaces, pumpRef });
  const swept = first.workspaces.calls.filter((item) => item.name === "sweep");
  assert.equal(swept.length, 1);
  assert.deepEqual(swept[0].options.openTickets, ["T-1"]);
  await second.pump.stop();
});

test("at its start the pump sweeps the worktrees of a board's tickets that are no longer open, once the board has worked in its directory", async () => {
  const board = withoutActors("pm");
  const pumpRef = { pump: null };
  const first = await rig({ board, pumpRef });
  await act(first.boards, story("Orbits"));
  await act(first.boards, story("Comets"));
  await first.settle();
  assert.ok(!first.workspaces.calls.some((item) => item.name === "sweep"), "nothing to sweep before the board worked");
  await first.pump.stop();
  await act(first.boards, { type: "cancel", actor: "human", ticket: "T-2" });
  const second = await rig({ board, runs: first.runs, workspaces: first.workspaces, pumpRef });
  const swept = first.workspaces.calls.filter((item) => item.name === "sweep");
  assert.equal(swept.length, 1);
  assert.deepEqual([swept[0].folder, swept[0].options.boardId, swept[0].options.openTickets], ["/project", BOARD, ["T-1"]]);
  await second.pump.stop();
});

/** A story T-1 groomed by the architect into development tasks, one per title (T-2, T-3, ...); nothing launched after. */
async function groomedInto(rigged, titles, type = "development") {
  const { boards, runs, settle } = rigged;
  await act(boards, story("Orbits"));
  await move(boards, "T-1", "refinement");
  await settle();
  for (const title of titles) await act(boards, { type: "create", actor: "architect", working: "T-1", parent: "T-1", ticketType: type, title });
  await act(boards, { type: "advance", actor: "architect", ticket: "T-1" });
  runs.end(runs.last().run.id);
  await settle();
}

test("an item whose place cannot be made is passed over in the same round, the next one launched, and the status names it", async () => {
  const workspaces = fakeWorkspaces();
  const rigged = await rig({ board: withoutActors("pm", "viability"), workspaces });
  const { boards, runs, pump, settle } = rigged;
  const open = workspaces.open;
  const refused = "The branch kanban/T-2 is checked out in /home/boards/x/work/T-9; a branch can be worked on in one folder only.";
  workspaces.open = async (folder, options) => (options.ticket.id === "T-2" ? { error: refused } : open(folder, options));
  await groomedInto(rigged, ["One", "Two"]);
  assert.deepEqual([runs.last().body.board.actor, runs.last().body.board.ticket], ["developer", "T-3"]);
  const status = pump.status(BOARD);
  assert.equal(status.waiting, null);
  assert.deepEqual(status.blocked, [{ ticket: "T-2", reason: PUMP_TEXT.place(refused) }]);
  assert.equal(status.paused, false);
  // Offered again at the next round: once its place can be made, it runs.
  workspaces.open = open;
  await act(boards, { type: "advance", actor: "developer", ticket: "T-3" });
  runs.end(runs.last().run.id);
  await settle();
  const next = runs.last().body.board;
  assert.ok(next.ticket === "T-2" || next.actor === "reviewer", JSON.stringify(next));
  assert.deepEqual(pump.status(BOARD).blocked, []);
});

test("when no item's place can be made the board waits a short time that does not grow, and any change tries again at once", async () => {
  const clock = fakeClock();
  const workspaces = fakeWorkspaces();
  const rigged = await rig({ board: withoutActors("pm", "viability"), workspaces, clock });
  const { boards, runs, pump, settle } = rigged;
  const open = workspaces.open;
  let failing = true;
  workspaces.open = async (folder, options) => (failing ? { error: "git: Unable to create '.git/index.lock': File exists." } : open(folder, options));
  await groomedInto(rigged, ["One", "Two"]);
  assert.equal(runs.launches.length, 1);
  let openCalls = 0;
  workspaces.open = async (folder, options) => {
    openCalls += 1;
    return failing ? { error: "git: Unable to create '.git/index.lock': File exists." } : open(folder, options);
  };
  const status = pump.status(BOARD);
  assert.equal(status.waiting, null, "not a wait that grows");
  assert.deepEqual(status.blocked.map((item) => item.ticket), ["T-2", "T-3"]);
  for (let round = 1; round <= 3; round += 1) {
    clock.advance(PUMP_LIMITS.blocked - 1);
    await settle();
    assert.equal(openCalls, 2 * (round - 1), "not before its time");
    clock.advance(1);
    await settle();
    assert.equal(openCalls, 2 * round, "every item tried again, each round after the same time");
  }
  // A change on the board tries again at once.
  failing = false;
  await act(boards, { type: "note", actor: "human", ticket: "T-1", note: "Go on." });
  await settle();
  assert.deepEqual([runs.last().body.board.actor, runs.last().body.board.ticket], ["developer", "T-2"]);
  assert.deepEqual(pump.status(BOARD).blocked, []);
});

test("starting a board again after a pause tries at once, whatever wait was in place", async () => {
  const clock = fakeClock();
  const { boards, runs, pump, settle } = await rig({ clock, board: withoutActors("pm") });
  await act(boards, story("Orbits"));
  await settle();
  runs.errorAnswer(runs.last().run.id);
  await settle();
  assert.ok(pump.status(BOARD).waiting);
  await boards.pause(BOARD);
  await settle();
  await boards.resume(BOARD);
  await settle();
  assert.equal(runs.launches.length, 2, "launched at once, not at the wait's hour");
  assert.equal(pump.status(BOARD).waiting, null);
});

test("a creator's review of a task works in the task's worktree, which stays open while the ticket is", async () => {
  const workspaces = holdingWorkspaces();
  const rigged = await rig({ board: withoutActors("pm", "viability"), workspaces });
  const { boards, runs, settle } = rigged;
  await groomedInto(rigged, ["Doc"], "docs");
  await act(boards, { type: "advance", actor: "writer", ticket: "T-2" });
  runs.end(runs.last().run.id);
  await settle();
  // The task's worktree is open: the review is there.
  let call = runs.last();
  assert.deepEqual([call.body.board.actor, call.body.board.ticket, call.body.board.start], ["architect", "T-2", "resumed"]);
  assert.equal(call.body.environment.folder, workspaces.workFolder(BOARD, "T-2"));
  await act(boards, { type: "approve", actor: "architect", ticket: "T-2" });
  runs.end(call.run.id);
  await settle();
  assert.equal((await ticket(boards, "T-2")).column, "merged");
  // The task's own worktree was not made for the review: it is closed by the merge, not by the end of the call.
  const closes = workspaces.calls.filter((item) => item.name === "close" && item.options.ticketId === "T-2");
  assert.equal(closes.length, 1);
});

test("a story a team created is reviewed in a folder made on its branch for that call, which is closed when the call ends", async () => {
  const workspaces = holdingWorkspaces();
  const rigged = await rig({ board: withoutActors("viability"), workspaces });
  const { boards, runs, settle } = rigged;
  // The PM's idle call creates the story; the architect grooms it into one doc task.
  await act(boards, { type: "create", actor: "pm", ticketType: "story", title: "Orbits", description: "Planets." });
  runs.end(runs.last().run.id);
  await settle();
  await move(boards, "T-1", "refinement");
  await settle();
  await drive(rigged, async ({ actor, ticket: id }) => {
    if (actor === "architect" && id === "T-1") return (await ticket(boards, "T-2")) ? { type: "advance", ticket: "T-1" } : { type: "create", working: "T-1", parent: "T-1", ticketType: "docs", title: "Doc" };
    if (actor === "writer") return { type: "advance", ticket: id };
    if (actor === "architect") return { type: "approve", ticket: id };
    return null;
  }, async () => runs.last().body.board.actor === "pm" && runs.last().body.board.ticket === "T-1");
  const call = runs.last();
  const own = workspaces.workFolder(BOARD, "T-1");
  assert.equal(call.body.environment.folder, own);
  const made = workspaces.calls.findLast((item) => item.name === "mergeFolder");
  assert.deepEqual([made.options.ticketId, made.options.into], ["T-1", "kanban/T-1"]);
  assert.ok(!workspaces.calls.some((item) => item.name === "close" && item.options.ticketId === "T-1"));
  await act(boards, { type: "approve", actor: "pm", ticket: "T-1" });
  runs.end(call.run.id);
  await settle();
  const closed = workspaces.calls.find((item) => item.name === "close" && item.options.ticketId === "T-1");
  assert.ok(closed, "the folder made for the call is closed when it ends");
  assert.equal(closed.options.keepBranch, true);
});

test("a merge ticket's own folder is closed when the merger's call ends, so another merge into that branch gets a place", async () => {
  const workspaces = holdingWorkspaces({ diverged: new Set(["kanban/T-2"]) });
  const rigged = await rig({ board: withoutActors("pm", "viability"), workspaces });
  const { boards, runs, settle } = rigged;
  await groomedInto(rigged, ["Doc"], "docs");
  await drive(rigged, async ({ actor, ticket: id }) => (actor === "writer" ? { type: "advance", ticket: id } : actor === "architect" ? { type: "approve", ticket: id } : null), async () => runs.last().body.board.actor === "merger");
  const merger = runs.last();
  const merge = merger.body.board.ticket;
  assert.equal(merger.body.environment.folder, workspaces.workFolder(BOARD, merge));
  await act(boards, { type: "advance", actor: "merger", ticket: merge });
  runs.end(merger.run.id);
  await settle();
  const closedAt = workspaces.calls.findIndex((item) => item.name === "close" && item.options.ticketId === merge && item.options.keepBranch === true);
  assert.ok(closedAt >= 0, "closed when the merger's call ended");
  // Its creator's review makes it again, after it was closed, on the receiving branch, and closes it again after.
  const madeAgain = workspaces.calls.findLastIndex((item) => item.name === "mergeFolder" && item.options.ticketId === merge);
  assert.ok(closedAt < madeAgain);
  const review = runs.last();
  assert.deepEqual([review.body.board.actor, review.body.board.ticket], ["architect", merge]);
  assert.equal(review.body.environment.folder, workspaces.workFolder(BOARD, merge));
  await act(boards, { type: "approve", actor: "architect", ticket: merge });
  runs.end(review.run.id);
  await settle();
  assert.equal(workspaces.calls.filter((item) => item.name === "close" && item.options.ticketId === merge).length >= 2, true);
  assert.equal((await ticket(boards, "T-2")).column, "merged");
});

test("a call that may not commit leaves its work folder as it found it; one that may, and one that began on changes, are left alone", async () => {
  const workspaces = fakeWorkspaces();
  const rigged = await rig({ board: withoutActors("pm", "viability"), workspaces });
  const { boards, runs, settle, logged } = rigged;
  await groomedInto(rigged, ["Step"]);
  const folder = workspaces.workFolder(BOARD, "T-2");
  // The developer may commit: nothing is undone after its call.
  await act(boards, { type: "advance", actor: "developer", ticket: "T-2" });
  runs.end(runs.last().run.id);
  await settle();
  assert.ok(!workspaces.calls.some((item) => item.name === "discard"));
  // The peer reviewer may not: the folder was clean when it began, so what it left is undone when it ends.
  const reviewer = runs.last();
  assert.equal(reviewer.body.board.actor, "reviewer");
  assert.ok(workspaces.calls.some((item) => item.name === "uncommitted" && item.folder === folder));
  workspaces.dirty[folder] = { files: ["scratch.txt"], count: 1, halfway: [] };
  await act(boards, { type: "ask", actor: "reviewer", ticket: reviewer.body.board.ticket, note: "No test." });
  runs.end(reviewer.run.id);
  await settle();
  assert.deepEqual(workspaces.calls.filter((item) => item.name === "discard").map((item) => item.folder), [folder]);
  // The developer again, then a review that begins on changes the developer left: nothing is undone, and the log says so.
  await act(boards, { type: "advance", actor: "developer", ticket: "T-2" });
  runs.end(runs.last().run.id);
  await settle();
  assert.equal(runs.last().body.board.actor, "reviewer");
  await act(boards, { type: "advance", actor: "reviewer", ticket: runs.last().body.board.ticket });
  runs.end(runs.last().run.id);
  await settle();
  assert.equal(workspaces.calls.filter((item) => item.name === "discard").length, 1);
  assert.ok(logged.some((line) => line.includes(folder) && /was not clean/.test(line)), logged.join("\n"));
});

test("a call whose verdict closed its work folder leaves nothing to undo: no attempt, no log line", async () => {
  const workspaces = fakeWorkspaces();
  const rigged = await rig({ board: withoutActors("pm", "viability"), workspaces });
  const { boards, runs, settle, logged } = rigged;
  await groomedInto(rigged, ["Doc"], "docs");
  const folder = workspaces.workFolder(BOARD, "T-2");
  await act(boards, { type: "advance", actor: "writer", ticket: "T-2" });
  runs.end(runs.last().run.id);
  await settle();
  // The creator's review works in the task's worktree, clean when it began: what it changes there would be undone.
  const review = runs.last();
  assert.deepEqual([review.body.board.actor, review.body.board.ticket, review.body.environment.folder], ["architect", "T-2", folder]);
  // Its approval merges the task, which closes the folder, before the call ends.
  await act(boards, { type: "approve", actor: "architect", ticket: "T-2" });
  await settle();
  assert.ok(workspaces.closed.has(folder));
  runs.end(review.run.id);
  await settle();
  assert.ok(!workspaces.calls.some((item) => item.name === "discard"), "no attempt to restore a closed folder");
  assert.ok(!logged.some((line) => line.includes(folder) && /undo|not clean/.test(line)), logged.join("\n"));
});

test("closing a ticket's work discards what it left and says so on the ticket; the board commits nothing", async () => {
  const workspaces = fakeWorkspaces();
  const rigged = await rig({ board: withoutActors("pm", "viability"), workspaces });
  const { boards, settle } = rigged;
  await groomedInto(rigged, ["Step"]);
  workspaces.closeAnswer = { removed: true, branch: "kanban/T-2", deleted: ["kanban/T-2"], discarded: { files: ["download.bin", "attachments/x.txt"], count: 2 } };
  await act(boards, { type: "cancel", actor: "human", ticket: "T-2", revision: (await ticket(boards, "T-2")).revision });
  await settle();
  const closed = workspaces.calls.find((item) => item.name === "close" && item.options.ticketId === "T-2");
  assert.deepEqual(Object.keys(closed.options).sort(), ["boardId", "keepBranch", "ticketId"]);
  const notes = (await boards.readTicket(BOARD, "T-2")).notes.filter((note) => note.kind === "system");
  assert.deepEqual(notes.map((note) => note.text), [PUMP_TEXT.discarded(workspaces.workFolder(BOARD, "T-2"), workspaces.closeAnswer.discarded)]);
  assert.match(notes[0].text, /download\.bin, attachments\/x\.txt/);
});

test("the tools learn what a run that may commit left uncommitted in its work folder, and nothing for any other run", async () => {
  const workspaces = fakeWorkspaces();
  const rigged = await rig({ board: withoutActors("pm", "viability"), workspaces });
  const { boards, runs, pump, settle } = rigged;
  const none = { files: [], count: 0, halfway: [] };
  await act(boards, story("Orbits"));
  await move(boards, "T-1", "refinement");
  await settle();
  assert.deepEqual(await pump.uncommitted(runs.last().run), none, "the architect works in the directory");
  await act(boards, { type: "create", actor: "architect", working: "T-1", parent: "T-1", ticketType: "development", title: "Step" });
  await act(boards, { type: "advance", actor: "architect", ticket: "T-1" });
  runs.end(runs.last().run.id);
  await settle();
  const folder = workspaces.workFolder(BOARD, "T-2");
  workspaces.dirty[folder] = { files: ["greet.mjs"], count: 1, halfway: [] };
  assert.deepEqual(await pump.uncommitted(runs.last().run), workspaces.dirty[folder]);
  await act(boards, { type: "advance", actor: "developer", ticket: "T-2" });
  runs.end(runs.last().run.id);
  await settle();
  assert.equal(runs.last().body.board.actor, "reviewer");
  assert.deepEqual(await pump.uncommitted(runs.last().run), none, "a peer review may not commit");
  assert.deepEqual(await pump.uncommitted({ id: "00000000-0000-4000-8000-00000000dead", board: { id: BOARD } }), none);
});

test("a folder made for one call is closed when its launch is refused, so the receiving branch is not left held", async () => {
  const workspaces = holdingWorkspaces({ diverged: new Set(["kanban/T-2"]) });
  const clock = fakeClock();
  const runs = fakeRuns(clock);
  const launch = runs.launch;
  runs.launch = async (body) => (body.board.actor === "merger" ? { status: 409, error: "Merger has agents without a model (Merge). Choose the model they run on." } : launch(body));
  const rigged = await rig({ board: withoutActors("pm", "viability"), workspaces, runs, clock });
  const { boards, pump } = rigged;
  await groomedInto(rigged, ["Doc"], "docs");
  const mergeTicket = async () => (await boards.readState(BOARD)).tickets.find((item) => item.type === "merge") ?? null;
  await drive(rigged, async ({ actor, ticket: id }) => (actor === "writer" ? { type: "advance", ticket: id } : actor === "architect" ? { type: "approve", ticket: id } : null), async () => Boolean(await mergeTicket()));
  const merge = (await mergeTicket()).id;
  assert.equal(pump.status(BOARD).paused, true);
  const madeAt = workspaces.calls.findIndex((item) => item.name === "mergeFolder" && item.options.ticketId === merge);
  const closedAt = workspaces.calls.findIndex((item) => item.name === "close" && item.options.ticketId === merge);
  assert.ok(madeAt >= 0, "its folder was made");
  assert.ok(closedAt > madeAt, "and closed after the launch was refused");
  assert.equal(workspaces.calls[closedAt].options.keepBranch, true);
  assert.ok(![...workspaces.held.values()].includes(workspaces.workFolder(BOARD, merge)), "the receiving branch is not held");
});

test("a folder made for one call whose launch a stop cut short is closed at the next look", async () => {
  const workspaces = holdingWorkspaces({ diverged: new Set(["kanban/T-2"]) });
  const clock = fakeClock();
  const runs = fakeRuns(clock);
  const launch = runs.launch;
  const pumpRef = { pump: null };
  let cut = true;
  runs.launch = async (body) => {
    // A reset while the merger's launch is under way: the pump drops what it was doing.
    if (body.board.actor === "merger" && cut) {
      cut = false;
      void pumpRef.pump.reset();
    }
    return launch(body);
  };
  const rigged = await rig({ board: withoutActors("pm", "viability"), workspaces, runs, clock, pumpRef });
  const { boards, settle } = rigged;
  await groomedInto(rigged, ["Doc"], "docs");
  const mergeTicket = async () => (await boards.readState(BOARD)).tickets.find((item) => item.type === "merge") ?? null;
  await drive(rigged, async ({ actor, ticket: id }) => (actor === "writer" ? { type: "advance", ticket: id } : actor === "architect" ? { type: "approve", ticket: id } : null), async () => Boolean(await mergeTicket()));
  const merge = (await mergeTicket()).id;
  await settle();
  const stoppedMerger = runs.launches.find((item) => item.body.board.actor === "merger");
  assert.ok(runs.stopped.includes(stoppedMerger.run.id), "the run the cut launch made is stopped");
  // The next look (the stopped run's end is one) closes the folder the cut launch left.
  rigged.pump.kick(BOARD);
  await settle();
  const closedAt = workspaces.calls.findIndex((item) => item.name === "close" && item.options.ticketId === merge);
  assert.ok(closedAt >= 0, "closed at the next look");
  assert.equal(workspaces.calls[closedAt].options.keepBranch, true);
  assert.ok(![...workspaces.held.values()].includes(workspaces.workFolder(BOARD, merge)), "the receiving branch is not held");
});

test("the note of what a close discarded fits a note, however long the paths, and always keeps the count", async () => {
  const folder = "/home/boards/x/work/T-2";
  const files = Array.from({ length: 20 }, (_, n) => `${String(n).padStart(2, "0")}/${"deep/".repeat(100)}file.txt`);
  assert.ok(files.every((path) => path.length > 500));
  const note = PUMP_TEXT.discarded(folder, { files, count: 25 });
  assert.ok(note.length <= LIMITS.note, `${note.length} characters`);
  assert.match(note, /\(25 paths\)/);
  assert.match(note, /Nothing of it was committed\.$/);
  assert.match(note, /^The board closed \/home\/boards\/x\/work\/T-2 /);
  // Each path is cut, so that more of them are named, and what is left out is counted.
  assert.ok(note.includes("00/deep/"));
  assert.match(note, /and \d+ more\./);
  // Short paths are named whole, as before.
  assert.equal(PUMP_TEXT.discarded(folder, { files: ["a.txt", "b.txt"], count: 3 }), `The board closed ${folder} and discarded what was left there uncommitted (3 paths): a.txt, b.txt, and 1 more. Nothing of it was committed.`);
});

test("a close whose discarded paths are long still says so on the ticket", async () => {
  const workspaces = fakeWorkspaces();
  const rigged = await rig({ board: withoutActors("pm", "viability"), workspaces });
  const { boards, settle } = rigged;
  await groomedInto(rigged, ["Step"]);
  const files = Array.from({ length: 20 }, (_, n) => `${n}/${"x".repeat(500)}`);
  workspaces.closeAnswer = { removed: true, branch: "kanban/T-2", deleted: ["kanban/T-2"], discarded: { files, count: 20 } };
  await act(boards, { type: "cancel", actor: "human", ticket: "T-2", revision: (await ticket(boards, "T-2")).revision });
  await settle();
  const notes = (await boards.readTicket(BOARD, "T-2")).notes.filter((note) => note.kind === "system");
  assert.equal(notes.length, 1);
  assert.match(notes[0].text, /\(20 paths\)/);
});

test("the tools learn nothing of the person's directory: a merger that works there is not held back by the person's changes", async () => {
  const workspaces = fakeWorkspaces();
  workspaces.fastForwardAnswer = { merged: false, reason: "kanban/T-1 has commits that kanban/T-2 does not have." };
  const rigged = await rig({ board: withoutActors("pm", "viability"), workspaces });
  const { runs, pump } = rigged;
  await groomedInto(rigged, ["Doc"], "docs");
  await drive(rigged, async ({ actor, ticket: id }) => (actor === "writer" ? { type: "advance", ticket: id } : actor === "architect" ? { type: "approve", ticket: id } : null), async () => runs.last().body.board.actor === "merger");
  const merger = runs.last();
  // The story's branch is checked out in the directory (the stand-in's mergeFolder answers it with no holder).
  assert.equal(merger.body.environment.folder, "/project");
  workspaces.dirty["/project"] = { files: ["mine.txt"], count: 1, halfway: [] };
  assert.deepEqual(await pump.uncommitted(merger.run), { files: [], count: 0, halfway: [] });
  assert.ok(!workspaces.calls.some((item) => item.name === "uncommitted" && item.folder === "/project"));
});

test("a creator's review in the directory, for a ticket with no branch, neither reads nor undoes the person's changes", async () => {
  const workspaces = fakeWorkspaces();
  const rigged = await rig({ board: withoutActors("viability"), workspaces });
  const { boards, runs, settle } = rigged;
  workspaces.dirty["/project"] = { files: ["mine.txt"], count: 1, halfway: [] };
  // The PM's idle call creates a story; the person moves it straight to Resolved, with no branch cut for it.
  await act(boards, { type: "create", actor: "pm", ticketType: "story", title: "Orbits", description: "Planets." });
  runs.end(runs.last().run.id);
  await settle();
  await move(boards, "T-1", "resolved");
  await settle();
  const review = runs.last();
  assert.deepEqual([review.body.board.actor, review.body.board.ticket], ["pm", "T-1"]);
  assert.equal((await ticket(boards, "T-1")).branch ?? null, null);
  assert.equal(review.body.environment.folder, "/project");
  await act(boards, { type: "approve", actor: "pm", ticket: "T-1" });
  runs.end(review.run.id);
  await settle();
  assert.ok(!workspaces.calls.some((item) => (item.name === "uncommitted" || item.name === "discard") && item.folder === "/project"), JSON.stringify(workspaces.calls.map((item) => [item.name, item.folder])));
});

test("what a sweep at start discarded is said on each ticket it was left on", async () => {
  const board = withoutActors("pm");
  const pumpRef = { pump: null };
  const first = await rig({ board, pumpRef });
  await act(first.boards, story("Orbits"));
  await act(first.boards, story("Comets"));
  await first.settle();
  await first.pump.stop();
  await act(first.boards, { type: "cancel", actor: "human", ticket: "T-2" });
  const discarded = { files: ["download.bin"], count: 1 };
  first.workspaces.sweep = async () => ({ closed: ["T-2"], errors: [], discarded: { "T-2": discarded } });
  const second = await rig({ board, runs: first.runs, workspaces: first.workspaces, pumpRef });
  const notes = (await second.boards.readTicket(BOARD, "T-2")).notes.filter((note) => note.kind === "system");
  assert.deepEqual(notes.map((note) => note.text), [PUMP_TEXT.discarded(first.workspaces.workFolder(BOARD, "T-2"), discarded)]);
  await second.pump.stop();
});

// After the first live run: a reopened story goes back to the team that designed it, on its saved context, told that it
// came back with a note; and a board's setup command runs in every work folder it makes.

/** A story designed into one task by the architect, built, reviewed, approved, merged: T-1 resolved for the person. */
async function resolvedStory(rigged) {
  const { boards, runs, settle } = rigged;
  const finish = async (action) => {
    if (action) await act(boards, { ...action, actor: runs.last().body.board.actor });
    runs.end(runs.last().run.id);
    await settle();
  };
  await act(boards, story("Orbits"));
  await settle();
  await finish({ type: "advance", ticket: "T-1" });
  assert.deepEqual([runs.last().body.board.actor, runs.last().body.board.ticket], ["architect", "T-1"]);
  await act(boards, { type: "create", actor: "architect", working: "T-1", parent: "T-1", ticketType: "development", title: "Gravity step" });
  const design = runs.last().run;
  await finish({ type: "advance", ticket: "T-1" });
  await finish({ type: "advance", ticket: "T-2" });
  await finish({ type: "advance", ticket: "T-3" });
  await finish({ type: "approve", ticket: "T-2" });
  const story1 = await ticket(boards, "T-1");
  assert.deepEqual([story1.column, story1.assignee], ["resolved", "human"]);
  return design;
}

test("a story the person reopens from Resolved goes to the architect, resumed on the context it designed it with, told it came back with the note", async () => {
  const rigged = await rig({ board: withoutActors("pm") });
  const { boards, runs, settle } = rigged;
  const design = await resolvedStory(rigged);
  assert.deepEqual((await ticket(boards, "T-1")).snapshots.architect, { session: design.sessions.lead, run: design.id }, "the team that designed the story will get it back");
  const before = runs.launches.length;
  await act(boards, { type: "reopen", actor: "human", ticket: "T-1", note: "The planets are drawn inside the star." });
  await settle();
  assert.equal(runs.launches.length, before + 1);
  const call = runs.last();
  assert.deepEqual([call.body.board.actor, call.body.board.ticket, call.body.board.start], ["architect", "T-1", "resumed"]);
  assert.deepEqual(call.body.session, { node: "lead", id: design.sessions.lead, fork: true });
  assert.equal(kindLine(call), KIND_TEXT.reopened({ id: "T-1" }, "the person"));
  assert.match(call.body.message.text, /The planets are drawn inside the star\./);
  assert.doesNotMatch(call.body.message.text, /The answer to your question/);
});

test("a story reopened for a team whose saved context is gone is taken fresh, told it came back with the note, not that earlier calls gave no verdict", async () => {
  const rigged = await rig({ board: withoutActors("pm") });
  const { boards, runs, settle } = rigged;
  const design = await resolvedStory(rigged);
  // The run the context was saved in is gone, and the runs cannot say which node it was: the call starts fresh.
  runs.forget(design.id);
  await act(boards, { type: "reopen", actor: "human", ticket: "T-1", note: "The planets are drawn inside the star." });
  await settle();
  const call = runs.last();
  assert.deepEqual([call.body.board.actor, call.body.board.ticket, call.body.board.start], ["architect", "T-1", "fresh"]);
  assert.equal(kindLine(call), KIND_TEXT.reopened({ id: "T-1" }, "the person"));
  assert.match(call.body.message.text, /The note it came back with, by the person:\n<board-text ticket="T-1">\nThe planets are drawn inside the star\./);
  assert.doesNotMatch(call.body.message.text, /ended without a verdict/);
});

test("a team that asked about a ticket gets it back reopened on the context it asked with", async () => {
  const rigged = await rig({ board: withoutActors("pm") });
  const { boards, runs, settle } = rigged;
  await act(boards, story("Orbits"));
  await settle();
  const first = runs.last().run;
  await act(boards, { type: "ask", actor: "viability", ticket: "T-1", note: "Which planets?" });
  runs.end(first.id);
  await settle();
  assert.deepEqual((await ticket(boards, "T-1")).snapshots.viability, { session: first.sessions.lead, run: first.id });
  await act(boards, { type: "reopen", actor: "human", ticket: "T-1", note: "The eight of the solar system." });
  await settle();
  const call = runs.last();
  assert.deepEqual([call.body.board.actor, call.body.board.ticket, call.body.board.start], ["viability", "T-1", "resumed"]);
  assert.equal((await ticket(boards, "T-1")).column, "backlog");
  // The ask's note is a question: the reopen is its creator's answer.
  assert.equal(kindLine(call), KIND_TEXT.answered({ id: "T-1" }, "the person"));
  assert.match(call.body.message.text, /The eight of the solar system\./);
});

test("a fresh call after a reopen does not count the calls without a verdict made before it", async () => {
  const rigged = await rig({ board: withoutActors("pm") });
  const { boards, runs, settle } = rigged;
  await act(boards, story("Orbits"));
  await settle();
  await act(boards, { type: "advance", actor: "viability", ticket: "T-1" });
  runs.end(runs.last().run.id);
  await settle();
  // The architect's first call ends without a verdict; its second asks the person, and its run's record is then deleted.
  assert.equal(runs.last().body.board.actor, "architect");
  runs.end(runs.last().run.id);
  await settle();
  const asking = runs.last();
  assert.equal(asking.body.board.actor, "architect");
  assert.match(asking.body.message.text, /ended without a verdict/);
  await act(boards, { type: "ask", actor: "architect", ticket: "T-1", note: "Which planets?" });
  runs.end(asking.run.id);
  await settle();
  runs.forget(asking.run.id);
  await act(boards, { type: "reopen", actor: "human", ticket: "T-1", note: "The eight of the solar system." });
  await settle();
  const call = runs.last();
  assert.deepEqual([call.body.board.actor, call.body.board.ticket, call.body.board.start], ["architect", "T-1", "fresh"]);
  assert.equal(kindLine(call), KIND_TEXT.reopened({ id: "T-1" }, "the person"));
  assert.doesNotMatch(call.body.message.text, /ended without a verdict/);
});

test("a team that first works on a ticket after it was reopened is not told it came back", async () => {
  const rigged = await rig({ board: withoutActors("pm") });
  const { boards, runs, settle } = rigged;
  await act(boards, story("Orbits"));
  await settle();
  await act(boards, { type: "ask", actor: "viability", ticket: "T-1", note: "Which planets?" });
  runs.end(runs.last().run.id);
  await settle();
  await act(boards, { type: "reopen", actor: "human", ticket: "T-1", note: "The eight of the solar system." });
  await settle();
  await act(boards, { type: "advance", actor: "viability", ticket: "T-1" });
  runs.end(runs.last().run.id);
  await settle();
  // The architect's first call on it, after the reopen, ends without a verdict; its second is a plain take.
  assert.equal(runs.last().body.board.actor, "architect");
  assert.doesNotMatch(runs.last().body.message.text, /It came back to you/);
  runs.end(runs.last().run.id);
  await settle();
  const call = runs.last();
  assert.deepEqual([call.body.board.actor, call.body.board.start], ["architect", "fresh"]);
  assert.doesNotMatch(call.body.message.text, /It came back to you/);
  assert.match(call.body.message.text, /ended without a verdict/);
});

/** Workspaces whose setup is recorded, answered by `answer(folder)`, which the test may hold. */
function setupWorkspaces(answer = async () => ({ ran: true, output: "installed\n" })) {
  const spaces = fakeWorkspaces();
  spaces.setups = [];
  spaces.setup = async (folder, options) => {
    spaces.setups.push({ folder, command: options.command });
    return answer(folder, options);
  };
  return spaces;
}

test("a board's setup command runs in each work folder before its call, never in the directory, and an empty one runs nothing", async () => {
  const workspaces = setupWorkspaces();
  const board = { ...withoutActors("pm", "viability"), source: { folder: "/project", setup: "npm run setup" } };
  const rigged = await rig({ board, workspaces });
  const { runs, logged } = rigged;
  await groomedInto(rigged, ["One"]);
  // The architect worked in the directory: no setup there. The developer's work folder was set up before its launch.
  assert.deepEqual(workspaces.setups, [{ folder: `/home/boards/${BOARD}/work/T-2`, command: "npm run setup" }]);
  assert.deepEqual([runs.last().body.board.actor, runs.last().body.board.ticket], ["developer", "T-2"]);
  assert.ok(logged.some((line) => line.includes("npm run setup") && line.includes("installed")), logged.join("\n"));
});

test("a board with no setup command sets up nothing", async () => {
  const workspaces = setupWorkspaces();
  const rigged = await rig({ board: withoutActors("pm", "viability"), workspaces });
  await groomedInto(rigged, ["One"]);
  assert.deepEqual([rigged.runs.last().body.board.actor, rigged.runs.last().body.board.ticket], ["developer", "T-2"]);
  assert.deepEqual(workspaces.setups, []);
});

test("a setup that fails passes its item over as blocked, with the command's words, and tries it again at the next round", async () => {
  const clock = fakeClock();
  let failing = true;
  const failure = 'The setup command "npm run setup" ended with exit code 1. Its last lines: npm ERR! missing script: setup';
  const workspaces = setupWorkspaces(async () => (failing ? { ran: true, error: failure, code: 1, output: "npm ERR! missing script: setup\n" } : { ran: true, output: "" }));
  const board = { ...withoutActors("pm", "viability"), source: { folder: "/project", setup: "npm run setup" } };
  const rigged = await rig({ board, workspaces, clock });
  const { runs, pump, settle } = rigged;
  await groomedInto(rigged, ["One"]);
  const launched = runs.launches.length;
  assert.notEqual(runs.last().body.board.actor, "developer");
  assert.deepEqual(pump.status(BOARD).blocked, [{ ticket: "T-2", reason: PUMP_TEXT.setupFailed(`/home/boards/${BOARD}/work/T-2`, failure) }]);
  assert.equal(pump.status(BOARD).paused, false);
  failing = false;
  clock.advance(PUMP_LIMITS.blocked);
  await settle();
  assert.equal(runs.launches.length, launched + 1);
  assert.deepEqual([runs.last().body.board.actor, runs.last().body.board.ticket], ["developer", "T-2"]);
  assert.deepEqual(pump.status(BOARD).blocked, []);
});

test("while a work folder is set up, the pump's status says which ticket's", async () => {
  let release;
  const held = new Promise((done) => (release = done));
  const workspaces = setupWorkspaces(async () => {
    await held;
    return { ran: true, output: "" };
  });
  const board = { ...withoutActors("pm", "viability"), source: { folder: "/project", setup: "npm ci" } };
  const rigged = await rig({ board, workspaces });
  const { boards, runs, pump, settle } = rigged;
  await act(boards, story("Orbits"));
  await move(boards, "T-1", "refinement");
  await settle();
  await act(boards, { type: "create", actor: "architect", working: "T-1", parent: "T-1", ticketType: "development", title: "One" });
  await act(boards, { type: "advance", actor: "architect", ticket: "T-1" });
  runs.end(runs.last().run.id);
  for (let n = 0; n < 400 && !pump.status(BOARD).setup.length; n += 1) await new Promise((done) => setTimeout(done, 5));
  const status = pump.status(BOARD);
  assert.equal(status.setup.length, 1);
  assert.equal(status.setup[0].ticket, "T-2");
  assert.equal(status.setup[0].folder, `/home/boards/${BOARD}/work/T-2`);
  assert.equal(typeof status.setup[0].since, "string");
  assert.deepEqual(status.running, []);
  release();
  await settle();
  assert.deepEqual(pump.status(BOARD).setup, []);
  assert.equal(runs.last().body.board.ticket, "T-2");
});

/**
 * A setup held until the test releases it, or until its signal aborts (as the workspaces' does): `rigged`, the
 * setup's signal once it began, and `release`. `obey`: whether it ends when its signal aborts.
 */
async function heldSetup({ obey = true } = {}) {
  let release;
  const held = new Promise((done) => (release = done));
  const seen = { signal: null };
  const workspaces = setupWorkspaces(async (folder, options) => {
    seen.signal = options.signal ?? null;
    const aborted = obey && options.signal ? new Promise((done) => options.signal.addEventListener("abort", done, { once: true })) : new Promise(() => {});
    const how = await Promise.race([held.then(() => "released"), aborted.then(() => "aborted")]);
    return how === "aborted" ? { ran: true, aborted: true, error: 'The setup command "npm ci" was stopped by the board before it ended.', output: "" } : { ran: true, output: "" };
  });
  const board = { ...withoutActors("pm", "viability"), source: { folder: "/project", setup: "npm ci" } };
  const rigged = await rig({ board, workspaces });
  const { boards, runs, pump } = rigged;
  await act(boards, story("Orbits"));
  await move(boards, "T-1", "refinement");
  await rigged.settle();
  await act(boards, { type: "create", actor: "architect", working: "T-1", parent: "T-1", ticketType: "development", title: "One" });
  await act(boards, { type: "advance", actor: "architect", ticket: "T-1" });
  runs.end(runs.last().run.id);
  for (let n = 0; n < 400 && !pump.status(BOARD).setup.length; n += 1) await new Promise((done) => setTimeout(done, 5));
  assert.equal(pump.status(BOARD).setup[0]?.ticket, "T-2");
  return { rigged, seen, release, launched: runs.launches.length };
}

test("a pause while a work folder is set up stops the setup, and nothing is launched", async () => {
  const { rigged, seen, launched } = await heldSetup();
  await rigged.boards.pause(BOARD);
  await rigged.settle();
  assert.equal(seen.signal.aborted, true);
  assert.equal(rigged.runs.launches.length, launched);
  assert.deepEqual(rigged.pump.status(BOARD).setup, []);
  assert.deepEqual(rigged.pump.status(BOARD).blocked, [], "a setup the board stopped is no failure");
  assert.equal((await ticket(rigged.boards, "T-2")).assignee, null, "the ticket is not taken");
});

test("a setup that goes on to its end after a pause launches nothing: the board is read again first", async () => {
  const { rigged, release, launched } = await heldSetup({ obey: false });
  await rigged.boards.pause(BOARD);
  release();
  await rigged.settle();
  assert.equal(rigged.runs.launches.length, launched);
  assert.equal((await ticket(rigged.boards, "T-2")).assignee, null, "the ticket is not taken");
});

test("a stop of the pump while a work folder is set up stops the setup, and returns at once", async () => {
  const { rigged, seen, launched } = await heldSetup();
  await rigged.pump.stop();
  assert.equal(seen.signal.aborted, true);
  assert.equal(rigged.runs.launches.length, launched);
});

test("a reset of the pump while a work folder is set up stops the setup, and returns at once", async () => {
  const { rigged, seen, launched } = await heldSetup();
  await rigged.pump.reset();
  assert.equal(seen.signal.aborted, true);
  assert.equal(rigged.runs.launches.length, launched);
});

test("a board deleted while a work folder is set up stops the setup, and the deletion goes through", async () => {
  const { rigged, seen, launched } = await heldSetup();
  await rigged.pump.beforeDelete(await rigged.boards.readBoard(BOARD));
  assert.equal(seen.signal.aborted, true);
  assert.equal(rigged.runs.launches.length, launched);
});

/** Workspaces that hold branches as git does, and record `update`, answering `updated` for every call. */
function updatingWorkspaces(updated = "forward") {
  const spaces = holdingWorkspaces();
  spaces.update = async (folder, options) => {
    spaces.calls.push({ name: "update", folder, options: structuredClone(options) });
    return { updated };
  };
  return spaces;
}

test("before a call in a ticket's work folder, the board brings it up to date with the branch it was cut from, and the message says so", async () => {
  const workspaces = updatingWorkspaces("merged");
  const rigged = await rig({ board: withoutActors("pm", "viability"), workspaces });
  const { boards, runs, settle } = rigged;
  await groomedInto(rigged, ["Doc"], "docs");
  // The writer takes its task: its folder is brought up to date with the story's branch first.
  let call = runs.last();
  assert.deepEqual([call.body.board.actor, call.body.board.ticket], ["writer", "T-2"]);
  const first = workspaces.calls.find((item) => item.name === "update");
  assert.deepEqual([first.options.boardId, first.options.ticket.id, first.options.parentBranch], [BOARD, "T-2", "kanban/T-1"]);
  assert.ok(workspaces.calls.findIndex((item) => item.name === "update") > workspaces.calls.findIndex((item) => item.name === "open"), "after the folder is opened");
  assert.ok(call.body.message.text.includes("\nYour work folder now has everything merged into kanban/T-1 so far.\n"), call.body.message.text);
  // Its creator's review, in the task's own folder: brought up to date too, and told what the work started from.
  await act(boards, { type: "advance", actor: "writer", ticket: "T-2" });
  runs.end(call.run.id);
  await settle();
  call = runs.last();
  assert.deepEqual([call.body.board.actor, call.body.board.ticket], ["architect", "T-2"]);
  assert.equal(workspaces.calls.filter((item) => item.name === "update").length, 2);
  assert.ok(call.body.message.text.includes("Branch: kanban/T-2\nBase: kanban/T-1\n"), call.body.message.text);
  assert.ok(call.body.message.text.includes("git diff kanban/T-1...kanban/T-2"));
  assert.ok(call.body.message.text.includes("Your work folder now has everything merged into kanban/T-1 so far."));
});

test("a work folder that could not be brought up to date is said so, and the call goes on there; a failure is logged and the call goes on", async () => {
  const workspaces = updatingWorkspaces("conflict");
  const rigged = await rig({ board: withoutActors("pm", "viability"), workspaces });
  await groomedInto(rigged, ["Doc"], "docs");
  assert.ok(rigged.runs.last().body.message.text.includes("Your work folder could not be brought up to date with kanban/T-1 (it conflicts with your commits); it is as you left it."));
  const failing = holdingWorkspaces();
  failing.update = async () => ({ error: "git merge failed in /x: boom" });
  home = join(root, `home-${++count}`);
  await mkdir(home, { recursive: true });
  const again = await rig({ board: withoutActors("pm", "viability"), workspaces: failing });
  await groomedInto(again, ["Doc"], "docs");
  assert.deepEqual([again.runs.last().body.board.actor, again.runs.last().body.board.ticket], ["writer", "T-2"]);
  assert.ok(!again.runs.last().body.message.text.includes("Your work folder"));
  assert.ok(again.logged.some((line) => line.includes("could not bring the work of T-2 up to date with kanban/T-1: git merge failed")), again.logged.join("\n"));
});

test("a ticket that went back to wait for the issues its team filed comes back to that team, resumed on the call that filed them, told so", async () => {
  const rigged = await rig({ board: withoutActors("pm", "viability"), workspaces: updatingWorkspaces("forward") });
  const { boards, runs, settle } = rigged;
  await groomedInto(rigged, ["Check the page"], "qa");
  let call = runs.last();
  assert.deepEqual([call.body.board.actor, call.body.board.ticket], ["qa", "T-2"]);
  await act(boards, { type: "create", actor: "qa", working: "T-2", ticketType: "issue", title: "Four buttons", description: "The toolbar has four." });
  await act(boards, { type: "note", actor: "qa", ticket: "T-2", note: "Five checks; the toolbar failed, filed as T-3." });
  await act(boards, { type: "advance", actor: "qa", ticket: "T-2" });
  const filing = call.run;
  runs.end(call.run.id);
  await settle();
  await drive(rigged, async ({ actor, ticket: id }) => (actor === "developer" || actor === "reviewer" ? { type: "advance", ticket: id } : actor === "qa" && id === "T-3" ? { type: "approve", ticket: id } : null), async () => runs.last().body.board.actor === "qa" && runs.last().body.board.ticket === "T-2");
  call = runs.last();
  const text = call.body.message.text;
  assert.deepEqual([call.body.board.start, call.body.session], ["resumed", { node: "lead", id: filing.sessions.lead, fork: true }]);
  assert.equal(kindLine(call), KIND_TEXT.waited({ id: "T-2" }, ["T-3"]));
  assert.ok(!text.includes("An earlier call"), text);
  assert.ok(text.includes("Your work folder now has everything merged into kanban/T-1 so far."));
});

test("closing every board's work, as a reset does first, leaves the person's repository no record of a work folder", async (t) => {
  const { execFileSync } = await import("node:child_process");
  const { realpath } = await import("node:fs/promises");
  const { workspaces: realWorkspaces } = await import("../board-workspaces.mjs");
  const env = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_AUTHOR_NAME: "Pat", GIT_AUTHOR_EMAIL: "pat@example.com", GIT_COMMITTER_NAME: "Pat", GIT_COMMITTER_EMAIL: "pat@example.com" };
  const git = (cwd, ...args) => execFileSync("git", args, { cwd, env, encoding: "utf8" }).trim();
  const directory = join(await realpath(root), `project-${count}`);
  await mkdir(directory);
  git(directory, "init", "--quiet", "--initial-branch=main");
  await writeFile(join(directory, "a.txt"), "a\n");
  git(directory, "add", "--all");
  git(directory, "commit", "--quiet", "-m", "First");
  const spaces = realWorkspaces({ home, identity: { name: "Pat", email: "pat@example.com" } });
  const opened = await spaces.open(directory, { boardId: BOARD, ticket: { id: "T-2", title: "Task" }, parentBranch: "main" });
  assert.equal(opened.error, undefined, opened.error);
  await writeFile(join(opened.folder, "left.txt"), "left\n");
  const rigged = await rig({ board: definition({ source: { folder: directory, setup: "" }, actors: withoutActors("pm").actors }), workspaces: spaces, start: false });
  t.after(() => rigged.pump.stop());
  assert.equal(git(directory, "worktree", "list", "--porcelain").split("\n").filter((line) => line.startsWith("worktree ")).length, 2);
  await rigged.pump.closeAllWork();
  assert.equal(git(directory, "worktree", "list", "--porcelain").split("\n").filter((line) => line.startsWith("worktree ")).length, 1);
  assert.equal(git(directory, "branch", "--list", "kanban/T-2-task"), "kanban/T-2-task", "the branch stays");
  // A board that never made a work folder, and one with no directory, are left alone.
  await rigged.pump.closeAllWork();
  assert.deepEqual(rigged.logged.filter((line) => line.startsWith("resetting")), []);
});

test("a reset halts the pump before it closes the work: a folder being opened is closed with the rest, and nothing new starts", async (t) => {
  const { execFileSync } = await import("node:child_process");
  const { realpath } = await import("node:fs/promises");
  const { workspaces: realWorkspaces } = await import("../board-workspaces.mjs");
  const env = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_AUTHOR_NAME: "Pat", GIT_AUTHOR_EMAIL: "pat@example.com", GIT_COMMITTER_NAME: "Pat", GIT_COMMITTER_EMAIL: "pat@example.com" };
  const git = (cwd, ...args) => execFileSync("git", args, { cwd, env, encoding: "utf8" }).trim();
  const worktrees = (cwd) => git(cwd, "worktree", "list", "--porcelain").split("\n").filter((line) => line.startsWith("worktree ")).length;
  const directory = join(await realpath(root), `project-${count}`);
  await mkdir(directory);
  git(directory, "init", "--quiet", "--initial-branch=main");
  await writeFile(join(directory, "a.txt"), "a\n");
  git(directory, "add", "--all");
  git(directory, "commit", "--quiet", "-m", "First");
  // The real workspaces, whose `open` waits for the test before it runs git: a look is caught in the middle of it.
  const spaces = realWorkspaces({ home, identity: { name: "Pat", email: "pat@example.com" } });
  let entered;
  const inOpen = new Promise((resolve) => (entered = resolve));
  let release;
  const gate = new Promise((resolve) => (release = resolve));
  const open = spaces.open;
  spaces.open = async (...args) => {
    entered();
    await gate;
    return open(...args);
  };
  const rigged = await rig({ board: definition({ source: { folder: directory, setup: "" }, actors: withoutActors("pm", "viability").actors }), workspaces: spaces });
  t.after(() => {
    release();
    return rigged.pump.stop();
  });
  const { boards, runs, pump, settle } = rigged;
  await act(boards, story("Orbits"));
  await move(boards, "T-1", "refinement");
  await settle();
  await act(boards, { type: "create", actor: "architect", working: "T-1", parent: "T-1", ticketType: "development", title: "Task" });
  await act(boards, { type: "advance", actor: "architect", ticket: "T-1" });
  const launched = runs.launches.length;
  runs.end(runs.last().run.id);
  await inOpen;
  // The reset: the pump halted at once, the runs stopped (a change the pump hears), then the work closed.
  pump.halt();
  await act(boards, story("After the halt"));
  pump.kick(BOARD);
  const closing = pump.closeAllWork();
  setTimeout(release, 50);
  await closing;
  await pump.reset();
  await settle();
  assert.equal(worktrees(directory), 1, git(directory, "worktree", "list"));
  assert.equal(runs.launches.length, launched, "nothing was launched after the halt");
});

test("a halted pump looks at nothing and launches nothing until its reset ends, and works again after", async () => {
  const rigged = await rig({ board: withoutActors("pm") });
  const { boards, runs, pump, settle } = rigged;
  pump.halt();
  await act(boards, story("Orbits"));
  await pump.kick(BOARD);
  await settle();
  assert.equal(runs.launches.length, 0);
  assert.deepEqual(rigged.workspaces.calls, []);
  await pump.reset();
  await act(boards, story("Moons"));
  await settle();
  assert.equal(runs.launches.length, 1);
  assert.equal(runs.last().body.board.ticket, "T-1");
  await pump.stop();
});

test("a creator's review whose ticket's parent has no branch compares with the nearest branch above it, else the base, as the work was cut", async () => {
  const { readFile } = await import("node:fs/promises");
  const workspaces = updatingWorkspaces("forward");
  const rigged = await rig({ board: withoutActors("pm", "viability"), workspaces });
  const { boards, runs, settle } = rigged;
  await groomedInto(rigged, ["Doc"], "docs");
  const call = runs.last();
  assert.deepEqual([call.body.board.actor, call.body.board.ticket], ["writer", "T-2"]);
  await act(boards, { type: "advance", actor: "writer", ticket: "T-2" });
  // The story's branch is no longer recorded: the nearest branch above the task is then the base.
  const file = join(home, "boards", BOARD, "state.json");
  const stored = JSON.parse(await readFile(file, "utf8"));
  delete stored.tickets.find((item) => item.id === "T-1").branch;
  await writeState(file, stored);
  runs.end(call.run.id);
  await settle();
  const review = runs.last();
  assert.deepEqual([review.body.board.actor, review.body.board.ticket], ["architect", "T-2"]);
  assert.ok(review.body.message.text.includes("Branch: kanban/T-2\nBase: main\n"), review.body.message.text);
  assert.equal(workspaces.calls.filter((item) => item.name === "update").at(-1).options.parentBranch, "main");
});

test("a ticket whose team filed an issue and ended its call without a verdict comes back to it resumed on that call, told that the issue is fixed, as after an advance", async () => {
  const rigged = await rig({ board: withoutActors("pm", "viability"), workspaces: updatingWorkspaces("forward") });
  const { boards, runs, settle } = rigged;
  await groomedInto(rigged, ["Check the page"], "qa");
  let call = runs.last();
  assert.deepEqual([call.body.board.actor, call.body.board.ticket], ["qa", "T-2"]);
  await act(boards, { type: "create", actor: "qa", working: "T-2", ticketType: "issue", title: "Four buttons", description: "The toolbar has four." });
  await act(boards, { type: "note", actor: "qa", ticket: "T-2", note: "Five checks; the toolbar failed, filed as T-3." });
  const filing = call.run;
  runs.end(call.run.id);
  await settle();
  assert.ok((await boards.readTicket(BOARD, "T-2")).notes.some((note) => Array.isArray(note.waits) && note.waits.join() === "T-3"));
  assert.deepEqual((await ticket(boards, "T-2")).snapshots.qa, { session: filing.sessions.lead, run: filing.id }, "the call that filed the issue handed its ticket over to it");
  await drive(rigged, async ({ actor, ticket: id }) => (actor === "developer" || actor === "reviewer" ? { type: "advance", ticket: id } : actor === "qa" && id === "T-3" ? { type: "approve", ticket: id } : null), async () => runs.last().body.board.actor === "qa" && runs.last().body.board.ticket === "T-2");
  call = runs.last();
  const text = call.body.message.text;
  assert.deepEqual([call.body.board.start, call.body.session], ["resumed", { node: "lead", id: filing.sessions.lead, fork: true }]);
  assert.equal(kindLine(call), KIND_TEXT.waited({ id: "T-2" }, ["T-3"]));
  assert.ok(!text.includes("An earlier call"), text);
});

// Several calls at once.

/** The board without some actors, with `slots` calls at once. */
const atOnce = (slots, ...without) => {
  const board = withoutActors(...without);
  return { ...board, settings: { ...board.settings, concurrency: slots } };
};

/**
 * Story T-1, which the architect's call breaks into `children` (`[type, title]`, T-2 on) and advances; that call
 * ended. The board is paused while the call creates them, so that the next look sees them all, in the queue's order.
 */
async function brokenInto(rigged, children) {
  const { boards, runs, settle } = rigged;
  await act(boards, story("Orbits"));
  await move(boards, "T-1", "refinement");
  await settle();
  const design = runs.last();
  assert.equal(design.body.board.actor, "architect");
  await boards.pause(BOARD);
  for (const [type, title] of children) await act(boards, { type: "create", actor: "architect", working: "T-1", parent: "T-1", ticketType: type, title });
  await act(boards, { type: "advance", actor: "architect", ticket: "T-1" });
  runs.end(design.run.id);
  await settle();
  await boards.resume(BOARD);
  await settle();
  return design;
}

test("two items of different teams in different places run at once, as many as the board's setting says", async () => {
  const rigged = await rig({ board: atOnce(2, "pm", "viability") });
  const { runs, pump } = rigged;
  await brokenInto(rigged, [["development", "Step"], ["qa", "Check"], ["design", "Look"]]);
  // The queue's order: the checks of built work first (the QA and design tickets), then new building.
  assert.deepEqual(runs.launches.slice(1).map((launch) => [launch.body.board.actor, launch.body.board.ticket]), [["qa", "T-3"], ["designer", "T-4"]]);
  assert.deepEqual(pump.status(BOARD).running.map((call) => [call.actor, call.ticket]), [["qa", "T-3"], ["designer", "T-4"]]);
  assert.deepEqual(runs.launches.slice(1).map((launch) => launch.body.environment.folder), [`/home/boards/${BOARD}/work/T-3`, `/home/boards/${BOARD}/work/T-4`]);
});

test("with three at once, a third team works too, and the queue's order decides which", async () => {
  const rigged = await rig({ board: atOnce(3, "pm", "viability") });
  await brokenInto(rigged, [["development", "Step"], ["qa", "Check"], ["design", "Look"]]);
  assert.deepEqual(rigged.runs.launches.slice(1).map((launch) => launch.body.board.ticket), ["T-3", "T-4", "T-2"]);
  assert.equal(rigged.pump.status(BOARD).running.length, 3);
});

test("two items of one team never run at once: the other slot goes to the next team's item", async () => {
  const rigged = await rig({ board: atOnce(2, "pm", "viability") });
  const { boards, runs, settle, pump } = rigged;
  await brokenInto(rigged, [["development", "One"], ["development", "Two"]]);
  assert.deepEqual(runs.launches.slice(1).map((launch) => [launch.body.board.actor, launch.body.board.ticket]), [["developer", "T-2"]]);
  const first = runs.last();
  await act(boards, { type: "advance", actor: "developer", ticket: "T-2" });
  runs.end(first.run.id);
  await settle();
  // The developer is free again, and the review of its work goes to the reviewer: both at once.
  assert.deepEqual(pump.status(BOARD).running.map((call) => [call.actor, call.ticket]).sort(), [["developer", "T-3"], ["reviewer", "T-4"]]);
});

test("two calls never share the directory: a second team's item there waits for the first to end", async () => {
  const rigged = await rig({ board: atOnce(2, "pm") });
  const { boards, runs, settle, pump } = rigged;
  await act(boards, story("First"));
  await act(boards, story("Second"));
  await move(boards, "T-2", "refinement");
  await settle();
  // Viability on T-1 and the architect on T-2 would both work in the directory: only the first of the queue runs.
  assert.deepEqual(pump.status(BOARD).running.map((call) => [call.actor, call.ticket]), [["viability", "T-1"]]);
  assert.equal(runs.launches.length, 1);
  await act(boards, { type: "advance", actor: "viability", ticket: "T-1" });
  runs.end(runs.last().run.id);
  await settle();
  assert.equal(pump.status(BOARD).running.length, 1);
  assert.equal(pump.status(BOARD).running[0].actor, "architect");
});

test("a merge into the directory waits while a call works there, and is done when it ends", async () => {
  const rigged = await rig({ board: atOnce(2, "pm") });
  const { boards, runs, settle, workspaces } = rigged;
  await act(boards, story("Working"));
  await settle();
  assert.equal(runs.last().body.board.actor, "viability");
  // A story of the person's, done with its branch: its merge into the directory's branch is owed.
  await act(boards, story("Done"));
  await act(boards, { type: "branch", ticket: "T-2", branch: "kanban/T-2" });
  await move(boards, "T-2", "done");
  await settle();
  assert.equal(workspaces.calls.filter((call) => call.name === "fastForward").length, 0);
  assert.equal((await ticket(boards, "T-2")).column, "done");
  await act(boards, { type: "advance", actor: "viability", ticket: "T-1" });
  runs.end(runs.launches[0].run.id);
  await settle();
  const forward = workspaces.calls.filter((call) => call.name === "fastForward");
  assert.deepEqual(forward.map((call) => [call.options.branch, call.options.into]), [["kanban/T-2", "main"]]);
  assert.equal((await ticket(boards, "T-2")).column, "merged");
});

test("a merge into a task's worktree waits while a call works there, and is a fast-forward when it ends", async () => {
  const workspaces = holdingWorkspaces();
  const rigged = await rig({ board: atOnce(2, "pm", "viability", "reviewer"), workspaces });
  const { boards, runs, settle } = rigged;
  await brokenInto(rigged, [["development", "Step"]]);
  const developer = runs.last();
  assert.deepEqual([developer.body.board.actor, developer.body.board.ticket], ["developer", "T-2"]);
  assert.equal((await ticket(boards, "T-2")).branch, "kanban/T-2");
  // A sub-task of T-2, done with its branch, while the developer works in T-2's worktree: its merge is owed there.
  await boards.pause(BOARD);
  await act(boards, { type: "create", actor: "developer", parent: "T-2", ticketType: "development", title: "Half a step" });
  await act(boards, { type: "branch", ticket: "T-3", branch: "kanban/T-3" });
  await move(boards, "T-3", "done");
  await boards.resume(BOARD);
  await settle();
  assert.equal(workspaces.calls.filter((call) => call.name === "fastForward").length, 0);
  assert.equal((await boards.readState(BOARD)).tickets.some((item) => item.type === "merge"), false);
  runs.end(developer.run.id);
  await settle();
  const forward = workspaces.calls.filter((call) => call.name === "fastForward");
  assert.deepEqual(forward.map((call) => [call.options.branch, call.options.into, call.options.allowWorktree]), [["kanban/T-3", "kanban/T-2", true]]);
  assert.equal((await ticket(boards, "T-3")).column, "merged");
});

test("the end of one call is handled while the other's work folder is set up, and the set-up call is launched after", async () => {
  let release;
  const held = new Promise((done) => (release = done));
  const workspaces = setupWorkspaces(async (folder) => {
    if (folder.endsWith("/T-3")) await held;
    return { ran: true, output: "" };
  });
  const board = { ...atOnce(2, "pm", "viability"), source: { folder: "/project", setup: "npm ci" } };
  const rigged = await rig({ board, workspaces, start: false });
  const { boards, runs, pump } = rigged;
  await pump.start();
  await act(boards, story("Orbits"));
  await move(boards, "T-1", "refinement");
  await rigged.settle();
  await boards.pause(BOARD);
  for (const [type, title] of [["qa", "Check"], ["development", "Step"]]) await act(boards, { type: "create", actor: "architect", working: "T-1", parent: "T-1", ticketType: type, title });
  await act(boards, { type: "advance", actor: "architect", ticket: "T-1" });
  runs.end(runs.last().run.id);
  await rigged.settle();
  await boards.resume(BOARD);
  for (let n = 0; n < 400 && !(pump.status(BOARD).setup.length && pump.status(BOARD).running.length); n += 1) await new Promise((done) => setTimeout(done, 5));
  assert.deepEqual(pump.status(BOARD).running.map((call) => call.ticket), ["T-2"]);
  assert.deepEqual(pump.status(BOARD).setup.map((entry) => entry.ticket), ["T-3"]);
  // QA's call ends while the developer's folder is set up: it is recorded at once, and the set-up holds its slot.
  const qa = runs.last();
  await act(boards, { type: "advance", actor: "qa", ticket: "T-2" });
  runs.end(qa.run.id);
  for (let n = 0; n < 400 && !(await boards.readTicket(BOARD, "T-2")).calls?.length; n += 1) await new Promise((done) => setTimeout(done, 5));
  assert.deepEqual((await boards.readTicket(BOARD, "T-2")).calls.map((call) => call.run), [qa.run.id]);
  // The slot QA freed may already be preparing the next item; the developer's set-up still holds its own.
  assert.ok(pump.status(BOARD).setup.some((entry) => entry.ticket === "T-3"));
  assert.ok(!runs.launches.some((launch) => launch.body.board.ticket === "T-3"));
  release();
  await rigged.settle();
  assert.ok(runs.launches.some((launch) => launch.body.board.actor === "developer" && launch.body.board.ticket === "T-3"));
  assert.deepEqual(pump.status(BOARD).setup, []);
  assert.ok(pump.status(BOARD).running.length <= 2);
});

test("a work folder being set up holds its slot: no third call starts while two hold the board's two", async () => {
  let release;
  const held = new Promise((done) => (release = done));
  const workspaces = setupWorkspaces(async (folder) => {
    if (folder.endsWith("/T-3")) await held;
    return { ran: true, output: "" };
  });
  const board = { ...atOnce(2, "pm", "viability"), source: { folder: "/project", setup: "npm ci" } };
  const rigged = await rig({ board, workspaces });
  const { boards, runs, pump } = rigged;
  await act(boards, story("Orbits"));
  await move(boards, "T-1", "refinement");
  await rigged.settle();
  await boards.pause(BOARD);
  for (const [type, title] of [["qa", "Check"], ["design", "Look"], ["development", "Step"]]) await act(boards, { type: "create", actor: "architect", working: "T-1", parent: "T-1", ticketType: type, title });
  await act(boards, { type: "advance", actor: "architect", ticket: "T-1" });
  runs.end(runs.last().run.id);
  await rigged.settle();
  await boards.resume(BOARD);
  for (let n = 0; n < 400 && !(pump.status(BOARD).setup.length && pump.status(BOARD).running.length); n += 1) await new Promise((done) => setTimeout(done, 5));
  assert.deepEqual(pump.status(BOARD).running.map((call) => call.ticket), ["T-2"]);
  assert.deepEqual(pump.status(BOARD).setup.map((entry) => entry.ticket), ["T-3"]);
  assert.ok(!runs.launches.some((launch) => launch.body.board.ticket === "T-4"), "the development ticket waits for a free slot");
  release();
  await rigged.settle();
  assert.deepEqual(pump.status(BOARD).running.map((call) => call.ticket).sort(), ["T-2", "T-3"]);
});

test("a new pump picks up every call in progress, and finishes each as it ends", async () => {
  const pumpRef = { pump: null };
  const board = atOnce(2, "pm", "viability");
  const first = await rig({ board, pumpRef });
  await brokenInto(first, [["qa", "Check"], ["design", "Look"]]);
  const [qa, designer] = first.runs.launches.slice(1);
  await first.pump.stop();
  const second = await rig({ board, runs: first.runs, workspaces: first.workspaces, pumpRef });
  assert.deepEqual(second.pump.status(BOARD).running.map((call) => call.run), [qa.run.id, designer.run.id]);
  await act(second.boards, { type: "advance", actor: "qa", ticket: "T-2" });
  await act(second.boards, { type: "advance", actor: "designer", ticket: "T-3" });
  first.runs.end(qa.run.id);
  first.runs.end(designer.run.id);
  await second.settle();
  for (const [id, call] of [["T-2", qa], ["T-3", designer]]) assert.deepEqual((await second.boards.readTicket(BOARD, id)).calls.map((item) => item.run), [call.run.id]);
  assert.deepEqual((await ticket(second.boards, "T-2")).snapshots.qa, { session: qa.run.sessions.lead, run: qa.run.id });
  assert.equal(first.runs.stopped.length, 0);
});

test("calls launched before a stop of the server that the pump had not written down are all picked up, each in its folder", async () => {
  const pumpRef = { pump: null };
  const board = atOnce(2, "pm", "viability");
  const runs = fakeRuns(fakeClock());
  runs.readEnvironments = async () => runs.launches.map((launch, index) => ({ id: `env-${index}`, folder: launch.body.environment.folder }));
  const launch = runs.launch;
  runs.launch = async (body) => {
    const answer = await launch(body);
    const run = runs.findRun(answer.run.id);
    (await run).environmentId = `env-${runs.launches.length - 1}`;
    return answer;
  };
  const first = await rig({ board, runs, pumpRef });
  await brokenInto(first, [["qa", "Check"], ["design", "Look"]]);
  await first.pump.stop();
  await rm(join(home, "boards", BOARD, "pump.json"), { force: true });
  const second = await rig({ board, runs, workspaces: first.workspaces, pumpRef });
  assert.deepEqual(second.pump.status(BOARD).running.map((call) => call.ticket).sort(), ["T-2", "T-3"]);
  assert.equal(runs.launches.length, 3);
});

test("a pause with two calls in progress launches nothing more; each call is finished when it ends", async () => {
  const rigged = await rig({ board: atOnce(2, "pm", "viability") });
  const { boards, runs, pump, settle } = rigged;
  await brokenInto(rigged, [["qa", "Check"], ["design", "Look"], ["development", "Step"]]);
  const [qa, designer] = runs.launches.slice(1);
  await boards.pause(BOARD);
  await act(boards, { type: "advance", actor: "qa", ticket: "T-2" });
  runs.end(qa.run.id);
  await settle();
  assert.equal(runs.launches.length, 3);
  assert.deepEqual(pump.status(BOARD).running.map((call) => call.ticket), ["T-3"]);
  assert.deepEqual((await boards.readTicket(BOARD, "T-2")).calls.map((item) => item.run), [qa.run.id]);
  runs.end(designer.run.id);
  await settle();
  assert.deepEqual(pump.status(BOARD).running, []);
  assert.equal((await ticket(boards, "T-3")).attempts, 1);
  await boards.resume(BOARD);
  await settle();
  assert.ok(runs.launches.length > 3);
});

test("a reset forgets every call in progress", async () => {
  const rigged = await rig({ board: atOnce(2, "pm", "viability") });
  await brokenInto(rigged, [["qa", "Check"], ["design", "Look"]]);
  assert.equal(rigged.pump.status(BOARD).running.length, 2);
  await rigged.pump.reset();
  assert.deepEqual(rigged.pump.status(BOARD).running, []);
});

test("a board with calls in progress is not deleted, even when one of them has ended", async () => {
  const rigged = await rig({ board: atOnce(2, "pm", "viability") });
  const { boards, runs, pump, settle } = rigged;
  await brokenInto(rigged, [["qa", "Check"], ["design", "Look"]]);
  await boards.pause(BOARD);
  runs.end(runs.launches[1].run.id);
  await settle();
  assert.equal(pump.status(BOARD).running.length, 1);
  const refused = await pump.beforeDelete(await boards.readBoard(BOARD)).then(() => null, (error) => error.message);
  assert.equal(refused, PUMP_TEXT.running("Galaxy"));
});

test("the tools learn what each call in progress left uncommitted in its own work folder", async () => {
  const rigged = await rig({ board: atOnce(2, "pm", "viability", "reviewer") });
  const { runs, pump, workspaces } = rigged;
  await brokenInto(rigged, [["development", "Step"], ["qa", "Check"]]);
  const calls = runs.launches.slice(1);
  assert.equal(calls.length, 2);
  for (const launch of calls) workspaces.dirty[launch.body.environment.folder] = { files: [`${launch.body.board.ticket}.txt`], count: 1, halfway: [] };
  for (const launch of calls) assert.deepEqual((await pump.uncommitted(launch.run)).files, [`${launch.body.board.ticket}.txt`]);
});

test("every act the pump makes for a call carries the call's run", async () => {
  const rigged = await rig({ board: atOnce(2, "pm", "viability") });
  const { boards, runs, settle } = rigged;
  const seen = [];
  const actOf = boards.act;
  boards.act = (id, action) => {
    seen.push(action);
    return actOf(id, action);
  };
  const design = await brokenInto(rigged, [["qa", "Check"], ["design", "Look"]]);
  const [qa, designer] = runs.launches.slice(1);
  await act(boards, { type: "advance", actor: "qa", ticket: "T-2" });
  runs.end(qa.run.id);
  runs.end(designer.run.id);
  await settle();
  const ofCalls = seen.filter((action) => ["call", "snapshot", "attempt"].includes(action.type));
  assert.deepEqual(ofCalls.map((action) => [action.type, action.ticket, action.run]), [
    ["call", "T-1", design.run.id], ["snapshot", "T-2", design.run.id], ["snapshot", "T-3", design.run.id], ["snapshot", "T-1", design.run.id],
    ["call", "T-2", qa.run.id], ["snapshot", "T-2", qa.run.id],
    ["call", "T-3", designer.run.id], ["attempt", "T-3", designer.run.id],
  ]);
});

test("a temporary failure of one call while another runs: the free slot goes to the next item, not to the team that failed", async () => {
  const clock = fakeClock();
  const rigged = await rig({ clock, board: atOnce(2, "pm", "viability") });
  const { runs, pump, settle } = rigged;
  await brokenInto(rigged, [["development", "Step"], ["qa", "Check"], ["design", "Look"]]);
  const [qa, designer] = runs.launches.slice(1);
  assert.deepEqual([qa.body.board.actor, designer.body.board.actor], ["qa", "designer"]);
  runs.errorAnswer(qa.run.id);
  await settle();
  // The developer has nothing to do with QA's failure: it takes the free slot at once.
  assert.deepEqual(pump.status(BOARD).running.map((call) => [call.actor, call.ticket]), [["designer", "T-4"], ["developer", "T-2"]]);
  assert.equal(runs.launches.filter((launch) => launch.body.board.actor === "qa").length, 1);
});

test("another call's verdict does not shorten the wait of a call that failed for a while, nor reset its count", async () => {
  const clock = fakeClock();
  const rigged = await rig({ clock, board: atOnce(2, "pm", "viability", "reviewer") });
  const { boards, runs, pump, settle } = rigged;
  await brokenInto(rigged, [["qa", "Check"], ["design", "Look"]]);
  const [qa, designer] = runs.launches.slice(1);
  runs.errorAnswer(qa.run.id);
  await settle();
  const until = pump.status(BOARD).waiting.until;
  assert.equal(until, new Date(clock.now() + PUMP_LIMITS.first).toISOString());
  // The designer ends with a verdict: QA's wait stays as it was.
  await act(boards, { type: "advance", actor: "designer", ticket: "T-3" });
  runs.end(designer.run.id);
  await settle();
  const qaCalls = () => runs.launches.filter((launch) => launch.body.board.actor === "qa");
  assert.equal(qaCalls().length, 1);
  assert.equal(pump.status(BOARD).waiting?.until, until);
  clock.advance(PUMP_LIMITS.first);
  await settle();
  assert.equal(qaCalls().length, 2);
  assert.deepEqual(qaCalls()[1].body.board, qa.body.board);
  // QA fails again: its wait doubles, whatever the others did meanwhile.
  runs.errorAnswer(qaCalls()[1].run.id);
  await settle();
  assert.equal(pump.status(BOARD).waiting.until, new Date(clock.now() + 2 * PUMP_LIMITS.first).toISOString());
});

/**
 * Runs whose launches are each compared, at the moment the pump launches, with what `launchInputs` answers for the
 * call the test expects (`expect`: the item's kind, team and ticket, and the place the pump makes for it), read from
 * the boards and the runs as they stand then, as another caller of `launchInputs` reads them.
 */
function comparingRuns(clock, rigRef) {
  const runs = fakeRuns(clock);
  const launch = runs.launch;
  runs.compared = [];
  runs.expect = null;
  runs.launch = async (body) => {
    if (runs.expect) {
      const { boards } = rigRef;
      const state = await boards.readState(BOARD);
      const { kind, ticket: ticketId, actor, place } = runs.expect;
      const item = { kind, ticket: ticketId, actor, arrival: state.tickets.find((entry) => entry.id === ticketId).arrival };
      const answer = await launchInputs(await boards.readBoard(BOARD), state, item, { place, records: await runs.readBoardRuns(BOARD), ticket: (id) => boards.readTicket(BOARD, id), runs });
      runs.compared.push({ body: structuredClone(body), answer });
    }
    return launch(body);
  };
  return runs;
}

/** The place the pump makes for a call on a story: the board's directory, on its base branch. */
const DIRECTORY = { folder: "/project", branch: "main" };

test("the pump's launch and launchInputs are equal for the same item", async () => {
  const clock = fakeClock();
  const rigRef = {};
  const runs = comparingRuns(clock, rigRef);
  runs.expect = { kind: "take", ticket: "T-1", actor: "viability", place: DIRECTORY };
  Object.assign(rigRef, await rig({ clock, runs, board: withoutActors("pm") }));
  await act(rigRef.boards, story("Orbits"));
  await rigRef.settle();
  assert.equal(runs.compared.length, 1);
  const [{ body, answer }] = runs.compared;
  assert.equal(body.board.start, "fresh");
  assert.deepEqual(answer, body);
});

test("the pump's launch and launchInputs are equal for a call that resumes a saved context", async () => {
  const clock = fakeClock();
  const rigRef = {};
  const runs = comparingRuns(clock, rigRef);
  Object.assign(rigRef, await rig({ clock, runs, board: withoutActors("pm") }));
  const design = await resolvedStory(rigRef);
  runs.expect = { kind: "take", ticket: "T-1", actor: "architect", place: DIRECTORY };
  await act(rigRef.boards, { type: "reopen", actor: "human", ticket: "T-1", note: "The planets are drawn inside the star." });
  await rigRef.settle();
  assert.equal(runs.compared.length, 1);
  const [{ body, answer }] = runs.compared;
  assert.equal(body.board.start, "resumed");
  assert.deepEqual(body.session, { node: "lead", id: design.sessions.lead, fork: true });
  assert.deepEqual(answer, body);
});
