// The pump of Kanban boards (web/board-pump.mjs) with a real boards API on a temporary home, and stand-ins for the
// runs (launched, changed, and ended by the test, as the engine would) and for the workspaces (git is tested in
// board-workspaces.test.mjs). A team's verdict is given the way its tools give it: through `boards.act` in its name.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, before, beforeEach, test } from "node:test";
import { PUMP_LIMITS, PUMP_TEXT, boardPump, readRulesTemplate } from "../board-pump.mjs";
import { boardsApi } from "../boards-api.mjs";
import { defaultBoard } from "../public/board.js";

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
    open: record("open", (folder, { boardId, ticket }) => ({ branch: ticket.branch ?? `kanban/${ticket.id}`, folder: `/home/boards/${boardId}/work/${ticket.id}` })),
    mergeFolder: record("mergeFolder", (folder, { into }) => ({ folder, branch: into, worktree: false })),
    close: record("close", { removed: true, committed: null, branch: null, deleted: [] }),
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
  board.source = { folder: "/project", base: "", setup: "" };
  board.settings = { ...board.settings, humanInTheLoop: false };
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
  const logged = [];
  const pump = boardPump({ boards, runs: runsApi, workspaces, rules: async () => [{ path: "AGENTS.md", text: "rules" }], clock, log: (message) => logged.push(message), home, writeState });
  pumpRef.pump = pump;
  if (start) await pump.start();
  const settle = () => pump.settle(BOARD);
  await settle();
  return { boards, runs: runsApi, workspaces, pump, clock, settle, logged, pumpRef };
}

const act = async (boards, action) => {
  const answer = await boards.act(BOARD, action);
  assert.equal(answer.refusal, undefined, answer.refusal);
  return answer;
};
/** The board without some of its actors. */
const withoutActors = (...ids) => definition({ actors: definition().actors.filter((actor) => !ids.includes(actor.id)) });
/** The person moves a ticket, with the revision it has now. */
const move = async (boards, id, column) => act(boards, { type: "move", actor: "human", ticket: id, column, revision: (await ticket(boards, id)).revision });
const ticket = async (boards, id) => (await boards.readState(BOARD)).tickets.find((item) => item.id === id);
const story = (title) => ({ type: "create", actor: "human", ticketType: "story", title, description: `${title}, described.` });

test("one run per board at a time, whatever the storm of kicks, and the queue goes by arrival", async () => {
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
  assert.equal(pump.status(BOARD).running.ticket, "T-1");
  runs.end(runs.last().run.id);
  await settle();
  // T-1 went on to Refinement with a new arrival, after T-2's: T-2 is next.
  assert.equal(runs.launches.length, 2);
  assert.deepEqual(runs.last().body.board, { id: BOARD, ticket: "T-2", arrival: 2, actor: "viability", start: "fresh" });
  assert.equal(runs.last().body.workflowId, "wf-viability");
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
  // 2: viability takes the story fresh, and rejects it to its creator.
  call = launched();
  assert.deepEqual([call.body.board.actor, call.body.board.ticket, call.body.board.start], ["viability", "T-1", "fresh"]);
  assert.match(call.body.message.text, /\nA ticket to take: T-1, a story ticket/);
  assert.match(call.body.message.text, /Planets orbit a star\./);
  await act(boards, { type: "reject", actor: "viability", ticket: "T-1", note: "Too vague: which planets?" });
  await finish();
  // 3 (and 8a): the PM is resumed on its snapshot, a branch of it, with the reasons.
  call = launched();
  assert.deepEqual([call.body.board.actor, call.body.board.ticket, call.body.board.start], ["pm", "T-1", "resumed"]);
  assert.deepEqual(call.body.session, { node: "lead", id: "s-1", fork: true });
  assert.match(call.body.message.text, /\nA story you created came back to Feedback: T-1\./);
  assert.match(call.body.message.text, /Too vague: which planets\?/);
  assert.doesNotMatch(call.body.message.text, /Planets orbit a star\./);
  await act(boards, { type: "reopen", actor: "pm", ticket: "T-1", note: "The eight planets of the solar system." });
  await finish();
  call = launched();
  assert.deepEqual([call.body.board.actor, call.body.board.start], ["viability", "fresh"]);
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
  await act(boards, { type: "reject", actor: "reviewer", ticket: "T-4", note: "The step has no test for two bodies." });
  await finish();
  // The coder takes its task again on the context it had (8b's mechanism), with the review's notes.
  call = launched();
  assert.deepEqual([call.body.board.actor, call.body.board.ticket, call.body.board.start], ["developer", "T-2", "resumed"]);
  assert.deepEqual(call.body.session, { node: "lead", id: developerRun.sessions.lead, fork: true });
  assert.match(call.body.message.text, /\nYour ticket came back to you after a review: T-2\./);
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
  assert.match(call.body.message.text, /Work: the branch kanban\/T-2; its folder is closed/);
  await act(boards, { type: "approve", actor: "architect", ticket: "T-2" });
  await finish();
  // Done authorizes the merge: a fast-forward into the story's branch, so the task is merged and its worktree closed.
  const forward = workspaces.calls.find((item) => item.name === "fastForward");
  assert.deepEqual([forward.options.branch, forward.options.into], ["kanban/T-2", "kanban/T-1"]);
  assert.equal((await ticket(boards, "T-2")).column, "merged");
  assert.ok(workspaces.calls.some((item) => item.name === "close" && item.options.ticketId === "T-2" && item.options.keepBranch === true));
  // 5 for QA, then 7: QA finds a bug and files an issue in the same call; its context is saved with it.
  call = launched();
  assert.deepEqual([call.body.board.actor, call.body.board.ticket, call.body.board.start], ["qa", "T-3", "fresh"]);
  await act(boards, { type: "create", actor: "qa", working: "T-3", ticketType: "issue", title: "Planets fall into the sun", description: "After ten orbits." });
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
  call = launched();
  assert.deepEqual([call.body.board.actor, call.body.board.ticket, call.body.board.start], ["qa", "T-3", "fresh"]);
  await act(boards, { type: "advance", actor: "qa", ticket: "T-3" });
  await finish();
  call = launched();
  assert.deepEqual([call.body.board.actor, call.body.board.ticket, call.body.board.start], ["architect", "T-3", "resumed"]);
  assert.deepEqual(call.body.session, { node: "lead", id: architectRun.sessions.lead, fork: true });
  await act(boards, { type: "approve", actor: "architect", ticket: "T-3" });
  await finish();
  // 9: every child finished, the story goes to its creator, the PM, resumed on the snapshot of the call that wrote it.
  call = launched();
  assert.deepEqual([call.body.board.actor, call.body.board.ticket, call.body.board.start], ["pm", "T-1", "resumed"]);
  assert.deepEqual(call.body.session, { node: "lead", id: "s-1", fork: true });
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
  const where = workspaces.calls.find((item) => item.name === "mergeFolder");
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
  await act(boards, { type: "reject", actor: "developer", ticket: "T-2", note: "I need the units to go on." });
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
  assert.equal(status.running, null);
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
  assert.equal(Date.parse(pump.status(BOARD).running.since), clock.now());
  // Once it works, the count of failures starts again.
  await act(boards, { type: "advance", actor: "viability", ticket: "T-1" });
  runs.end(runs.last().run.id);
  await settle();
  assert.equal(pump.status(BOARD).running.actor, "architect");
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

test("a resumed launch that fell back to a new conversation is stopped and launched again fresh, with the fresh message", async () => {
  const board = definition({ actors: definition().actors.filter((actor) => actor.id !== "pm") });
  const { boards, runs, settle } = await rig({ board });
  await act(boards, story("Orbits"));
  await settle();
  await act(boards, { type: "reject", actor: "viability", ticket: "T-1", note: "No." });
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
  const where = workspaces.calls.find((item) => item.name === "mergeFolder");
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
  assert.equal(second.pump.status(BOARD).running.run, first.runs.last().run.id);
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
  const board = definition({ source: { folder: "projects/galaxy", base: "", setup: "" } });
  const { boards, runs, workspaces, pump, settle } = await rig({ board });
  await act(boards, story("Orbits"));
  await settle();
  assert.equal(runs.launches.length, 0);
  assert.deepEqual(workspaces.calls, []);
  assert.equal(pump.status(BOARD, board).problem, PUMP_TEXT.notAbsolute("projects/galaxy"));
});

test("a board with no directory launches nothing and says so", async () => {
  const board = definition({ source: { folder: "", base: "", setup: "" } });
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
    assert.equal(answer.pump.running.ticket, "T-1");
    assert.equal(answer.pump.running.actor, "viability");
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
  assert.deepEqual(pump.status(BOARD), { running: null, waiting: null, paused: false, problem: null });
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
    if (!holder) return { folder: spaces.workFolder(options.boardId, options.ticketId), branch: options.into, worktree: true };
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
  // A temporary failure is told the same.
  runs.errorAnswer(again.run.id);
  await settle();
  rigged.clock.advance(PUMP_LIMITS.first);
  await settle();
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
  const open = workspaces.open;
  workspaces.open = async (folder, options) => {
    await slow;
    return open(folder, options);
  };
  runs.end(runs.last().run.id);
  await new Promise((done) => setTimeout(done, 20));
  const server = createServer(async (req, res) => {
    if (!(await boards(req, res, new URL(req.url, "http://x").pathname))) json(res, 404, {});
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  try {
    const deleting = fetch(`http://127.0.0.1:${server.address().port}/api/boards/${BOARD}`, { method: "DELETE" });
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

test("a place git could not make is tried again after a wait, and the board is not paused", async () => {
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
  assert.match(status.waiting.reason, /index\.lock/);
  failing = false;
  clock.advance(PUMP_LIMITS.first);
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
  assert.equal(pump.status(BOARD).running.ticket, "T-1");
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
  assert.equal(second.pump.status(BOARD).running.run, first.runs.last().run.id);
  assert.equal(first.runs.launches.length, 1);
  await act(second.boards, { type: "advance", actor: "viability", ticket: "T-1" });
  first.runs.end(first.runs.last().run.id);
  await second.settle();
  assert.equal(first.runs.launches.length, 2);
  assert.equal((await second.boards.readTicket(BOARD, "T-1")).calls.length, 1);
});

test("a board whose directory is not an absolute path runs no git for a merge", async () => {
  const board = definition({ source: { folder: "relative/project", base: "", setup: "" } });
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
  const open = workspaces.open;
  workspaces.open = async (folder, options) => {
    await slow;
    return open(folder, options);
  };
  runs.end(runs.last().run.id);
  await new Promise((done) => setTimeout(done, 20));
  let reset = false;
  const resetting = pump.reset().then(() => (reset = true));
  await new Promise((done) => setTimeout(done, 20));
  assert.equal(reset, false, "the reset waits for the pass");
  release();
  await resetting;
  await settle();
  assert.equal(runs.launches.length, 1);
  assert.deepEqual(pump.status(BOARD), { running: null, waiting: null, paused: false, problem: null });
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
