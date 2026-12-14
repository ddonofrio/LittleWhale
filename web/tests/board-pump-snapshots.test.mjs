// The attention snapshot of the board's pump (web/board-pump.mjs), as one table: every way a ticket leaves a team
// crossed with every way it comes back, for a team that worked the ticket and for one that created it. Whenever the
// ticket comes back, the team is called on the context it had when it handed the ticket over (a branch of that call's
// session), with a line that says what came back. A real boards API on a temporary home, and stand-ins for the runs
// and the workspaces, as in board-pump.test.mjs; a team acts in the name of its call, as the board's tools do.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, before, test } from "node:test";
import { KIND_TEXT } from "../board-messages.mjs";
import { boardPump } from "../board-pump.mjs";
import { boardsApi } from "../boards-api.mjs";
import { defaultBoard } from "../public/board.js";

const BOARD = "3e0a0b00-0000-4000-8000-000000000004";
let root;
let count = 0;
before(async () => {
  root = await mkdtemp(join(tmpdir(), "littlewhale-snapshots-"));
});
after(async () => {
  await rm(root, { recursive: true, force: true });
});

let tick = 0;
const later = () => new Date(Date.UTC(2026, 11, 14, 12, 0, 0) + ++tick * 1000).toISOString();

async function writeState(file, value) {
  await mkdir(dirname(file), { recursive: true });
  const temporary = `${file}.${process.pid}.${Math.random().toString(16).slice(2)}.tmp`;
  await writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`);
  await rename(temporary, file);
}

/** Runs as the runs API gives them to a board; a resumed run's session is a branch of the one it resumed. */
function fakeRuns() {
  const runs = new Map();
  const listeners = new Set();
  const launches = [];
  let n = 0;
  const workflow = { nodes: [{ id: "start", kind: "user" }, { id: "lead", kind: "harness" }, { id: "end", kind: "user" }] };
  return {
    launches,
    async launch(body) {
      const id = `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;
      const run = {
        id, status: "running", startedAt: later(), workflowId: body.workflowId, workflow, board: { ...body.board },
        sessions: { lead: body.session ? `branch-${n}-of-${body.session.id}` : `s-${n}` }, resume: body.session ? { ...body.session } : null,
      };
      runs.set(id, run);
      launches.push({ body, run });
      return { status: 201, run: structuredClone(run) };
    },
    onChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    readBoardRuns: async (boardId) => [...runs.values()].filter((run) => run.board.id === boardId).map((run) => ({
      id: run.id, ticket: run.board.ticket, arrival: run.board.arrival, actor: run.board.actor, start: run.board.start, status: run.status,
      startedAt: run.startedAt, endedAt: run.endedAt ?? null, tokens: null, cost: null, active: run.status === "running",
    })),
    findRun: async (id) => (runs.has(id) ? structuredClone(runs.get(id)) : null),
    readEnvironments: async () => [],
    readLogGroups: async () => [],
    stop: async () => {},
    end(id) {
      const run = runs.get(id);
      Object.assign(run, { status: "finished", endedAt: later() });
      for (const listener of listeners) listener({ kind: "ended", reason: "finished", run: structuredClone(run) });
    },
  };
}

/** Workspaces that make every place and merge every branch at once. */
function fakeWorkspaces() {
  const workFolder = (boardId, ticketId) => `/home/boards/${boardId}/work/${ticketId}`;
  return {
    workFolder,
    fastForwardAnswer: null,
    prepare: async () => ({ base: "main", created: [], initialized: false, note: null }),
    branch: async (folder, { ticket }) => ({ branch: `kanban/${ticket.id}` }),
    open: async (folder, { boardId, ticket }) => ({ branch: `kanban/${ticket.id}`, folder: workFolder(boardId, ticket.id) }),
    mergeFolder: async (folder, { into, holder }) => ({ folder: holder ?? folder, branch: into }),
    close: async () => ({ removed: true, discarded: { files: [], count: 0 } }),
    exists: async () => true,
    uncommitted: async () => ({ files: [], count: 0, halfway: [] }),
    discard: async () => ({ discarded: { files: [], count: 0 }, halfway: [] }),
    sweep: async () => ({ closed: [], errors: [] }),
    authorFor: async () => ({ author: { name: "Pat Person", email: "pat@example.com" }, trailer: "" }),
    async fastForward() {
      return this.fastForwardAnswer ?? { merged: true, head: "abc" };
    },
  };
}

/**
 * A started board of the default teams, one call at a time so that the order is the queue's, with the helpers a row
 * plays with: `next(actor, ticket)` the call launched last, checked to be that team's on that ticket; `as(call,
 * action)` an act in the call's name; `end(call)` its run ended; `verdict(actor, ticket, action)` all three.
 */
async function started({ without = [], humanInTheLoop = false } = {}) {
  const home = join(root, `home-${++count}`);
  await mkdir(home, { recursive: true });
  const board = defaultBoard();
  board.id = BOARD;
  board.name = "Galaxy";
  board.actors = board.actors.filter((actor) => !without.includes(actor.id)).map((actor) => (actor.kind === "team" ? { ...actor, workflowId: `wf-${actor.id}` } : actor));
  board.source = { folder: "/project", base: "", setup: "" };
  board.settings = { ...board.settings, humanInTheLoop, concurrency: 1 };
  await writeFile(join(home, "boards.json"), JSON.stringify({ boards: [board] }));
  const runs = fakeRuns();
  const workspaces = fakeWorkspaces();
  const ref = { pump: null };
  const boards = boardsApi({ home, readJson: async () => null, json: () => {}, writeState, serialize: ((writing) => (task) => (writing = writing.catch(() => {}).then(task)))(Promise.resolve()), now: later, beforeDelete: (value) => ref.pump.beforeDelete(value), pumpStatus: () => null });
  await boards.resume(BOARD);
  ref.pump = boardPump({ boards, runs, workspaces, clock: { now: () => Date.UTC(2026, 11, 14, 12, 0, 0), setTimeout: () => 0, clearTimeout: () => {} }, log: () => {}, home, writeState });
  await ref.pump.start();
  const settle = () => ref.pump.settle(BOARD);
  await settle();
  const act = async (action) => {
    const answer = await boards.act(BOARD, action);
    assert.equal(answer.refusal, undefined, answer.refusal);
    return answer;
  };
  const h = {
    boards, runs, workspaces, settle, act,
    ticket: async (id) => (await boards.readState(BOARD)).tickets.find((item) => item.id === id),
    next(actor, ticketId) {
      const call = runs.launches.at(-1);
      assert.deepEqual([call?.body.board.actor, call?.body.board.ticket], [actor, ticketId], `the call launched last is ${actor}'s on ${ticketId}`);
      return call;
    },
    as: (call, action) => act({ ...action, actor: call.body.board.actor, run: call.run.id }),
    async end(call) {
      runs.end(call.run.id);
      await settle();
    },
    async verdict(actor, ticketId, action = null) {
      const call = h.next(actor, ticketId);
      if (action) await h.as(call, { ticket: ticketId, ...action });
      await h.end(call);
      return call;
    },
    /** The person writes story T-1 and moves it to Refinement; the architect's call creates `children` under it and advances it. */
    async designed(children) {
      await act({ type: "create", actor: "human", ticketType: "story", title: "Orbits", description: "Planets orbit a star." });
      await act({ type: "move", actor: "human", ticket: "T-1", column: "refinement", revision: (await h.ticket("T-1")).revision });
      await settle();
      const call = h.next("architect", "T-1");
      for (const child of children) await h.as(call, { type: "create", working: "T-1", parent: "T-1", ...child });
      await h.as(call, { type: "advance", ticket: "T-1" });
      await h.end(call);
      return call;
    },
  };
  return h;
}

/** A development ticket T-2 the developer advanced in call `out`, its review T-3 taken by the reviewer, not ended. */
async function inReview(h) {
  const design = await h.designed([{ ticketType: "development", title: "Step", description: "The gravity step." }]);
  const out = await h.verdict("developer", "T-2", { type: "advance", note: "The step is in." });
  return { design, out, review: h.next("reviewer", "T-3") };
}

/** A QA ticket T-2 whose call `out` filed issue T-3 from it, with `verdict` (an advance) or none; then the issue built and reviewed. */
async function filedFrom(h, verdict) {
  await h.designed([{ ticketType: "qa", title: "Check the orbits", description: "Play it." }]);
  const out = h.next("qa", "T-2");
  await h.as(out, { type: "create", ticketType: "issue", title: "Planets fall", description: "After ten orbits.", working: "T-2" });
  if (verdict) await h.as(out, { ticket: "T-2", ...verdict });
  await h.end(out);
  await h.verdict("developer", "T-3", { type: "advance" });
  await h.verdict("reviewer", "T-4", { type: "advance" });
  return out;
}

/**
 * The rows: `who` handed the ticket over, as the team that `worked` it or `created` it; `out`, how it left the team;
 * `back`, how it came back. `play` drives the board to the call that is expected to be resumed, and answers `{ out,
 * back, line, note }`: the call whose context it must be, the call launched now, its expected second line, and the
 * words of what came back that the message carries.
 */
const ROWS = [
  {
    who: "worked", out: "advance", back: "returned", without: ["pm"],
    async play(h) {
      await h.act({ type: "create", actor: "human", ticketType: "story", title: "Orbits", description: "Planets orbit a star." });
      await h.settle();
      const out = await h.verdict("viability", "T-1", { type: "advance", note: "Worth doing." });
      await h.verdict("architect", "T-1", { type: "return", note: "Say which planets." });
      return { out, back: h.next("viability", "T-1"), line: KIND_TEXT.returned({ id: "T-1" }, "Architect"), note: "Say which planets." };
    },
  },
  {
    who: "worked", out: "return", back: "advanced to it again", without: ["pm"],
    async play(h) {
      await h.act({ type: "create", actor: "human", ticketType: "story", title: "Orbits", description: "Planets orbit a star." });
      await h.settle();
      await h.verdict("viability", "T-1", { type: "advance" });
      const out = await h.verdict("architect", "T-1", { type: "return", note: "Say which planets." });
      await h.verdict("viability", "T-1", { type: "advance", note: "The eight of the solar system." });
      return { out, back: h.next("architect", "T-1"), line: KIND_TEXT.back({ id: "T-1" }), note: "The eight of the solar system." };
    },
  },
  {
    who: "worked", out: "ask", back: "answered", without: ["pm", "viability"],
    async play(h) {
      await h.designed([{ ticketType: "development", title: "Step" }]);
      const out = await h.verdict("developer", "T-2", { type: "ask", note: "SI units or astronomical?" });
      await h.verdict("architect", "T-2", { type: "reopen", note: "Astronomical units." });
      return { out, back: h.next("developer", "T-2"), line: KIND_TEXT.answered({ id: "T-2" }, "Architect"), note: "Astronomical units." };
    },
  },
  {
    who: "worked", out: "advance to its review", back: "reviewed", without: ["pm", "viability"],
    async play(h) {
      const { out, review } = await inReview(h);
      await h.as(review, { type: "ask", ticket: "T-3", note: "The step has no test." });
      await h.end(review);
      return { out, back: h.next("developer", "T-2"), line: KIND_TEXT.reviewed({ id: "T-2" }), note: "The step has no test." };
    },
  },
  {
    who: "worked", out: "ask, as a peer reviewer", back: "the next round of review", without: ["pm", "viability"],
    async play(h) {
      const { review } = await inReview(h);
      await h.as(review, { type: "ask", ticket: "T-3", note: "The step has no test." });
      await h.end(review);
      await h.verdict("developer", "T-2", { type: "advance", note: "A test of two bodies is in." });
      return { out: review, back: h.next("reviewer", "T-4"), line: KIND_TEXT.reviewAgain({ id: "T-4" }, "T-2", "Developer") };
    },
  },
  {
    who: "worked", out: "advance", back: "reopened by its creator", without: ["pm", "viability"],
    async play(h) {
      const { out } = await inReview(h);
      await h.verdict("reviewer", "T-3", { type: "advance" });
      await h.verdict("architect", "T-2", { type: "reopen", note: "The planets are drawn inside the star." });
      return { out, back: h.next("developer", "T-2"), line: KIND_TEXT.reopened({ id: "T-2" }, "Architect"), note: "The planets are drawn inside the star." };
    },
  },
  {
    who: "worked", out: "advance", back: "moved back by the person", without: ["pm", "viability", "reviewer"],
    async play(h) {
      await h.designed([{ ticketType: "development", title: "Step" }]);
      const out = await h.verdict("developer", "T-2", { type: "advance", note: "The step is in." });
      const review = h.next("architect", "T-2");
      await h.act({ type: "move", actor: "human", ticket: "T-2", column: "todo", note: "Use the new physics library.", revision: (await h.ticket("T-2")).revision });
      await h.end(review);
      return { out, back: h.next("developer", "T-2"), line: KIND_TEXT.back({ id: "T-2" }), note: "Use the new physics library." };
    },
  },
  {
    who: "worked", out: "advance, waiting for the issue it filed", back: "what it waited for is in", without: ["pm", "viability"],
    async play(h) {
      const out = await filedFrom(h, { type: "advance", note: "One check failed: T-3." });
      await h.verdict("qa", "T-3", { type: "approve" });
      return { out, back: h.next("qa", "T-2"), line: KIND_TEXT.waited({ id: "T-2" }, ["T-3"]) };
    },
  },
  {
    who: "worked", out: "an end with no verdict, waiting for the issue it filed", back: "what it waited for is in", without: ["pm", "viability"],
    async play(h) {
      const out = await filedFrom(h, null);
      await h.verdict("qa", "T-3", { type: "approve" });
      return { out, back: h.next("qa", "T-2"), line: KIND_TEXT.waited({ id: "T-2" }, ["T-3"]) };
    },
  },
  {
    who: "worked", out: "advance, then a later call with no verdict", back: "taken again", without: ["pm", "viability"],
    async play(h) {
      const { out, review } = await inReview(h);
      await h.as(review, { type: "ask", ticket: "T-3", note: "The step has no test." });
      await h.end(review);
      // The call it came back to ends without a verdict: it hands nothing over, so the next call is the same return.
      const idle = await h.verdict("developer", "T-2");
      const back = h.next("developer", "T-2");
      assert.notEqual(back.body.session?.id, idle.run.sessions.lead);
      return { out, back, line: KIND_TEXT.reviewed({ id: "T-2" }), note: "The step has no test." };
    },
  },
  {
    who: "worked", out: "ask, as its holder, in a call on another ticket", back: "answered", without: ["pm", "viability", "reviewer"],
    async play(h) {
      await h.designed([{ ticketType: "development", title: "Step" }]);
      await h.verdict("developer", "T-2", { type: "advance" });
      // The architect reviews T-2 and, in the same call, asks the person about the story it holds.
      const out = h.next("architect", "T-2");
      await h.as(out, { type: "ask", ticket: "T-1", note: "Elliptical orbits, or circles?" });
      await h.end(out);
      assert.equal((await h.ticket("T-2")).attempts, 0, "a call that handed a ticket over counts no attempt");
      await h.act({ type: "reopen", actor: "human", ticket: "T-1", note: "Elliptical.", revision: (await h.ticket("T-1")).revision });
      await h.settle();
      return { out, back: h.next("architect", "T-1"), line: KIND_TEXT.answered({ id: "T-1" }, "the person"), note: "Elliptical." };
    },
  },
  {
    who: "created", out: "create", back: "Feedback", without: ["pm", "viability"],
    async play(h) {
      const out = await h.designed([{ ticketType: "development", title: "Step" }]);
      await h.verdict("developer", "T-2", { type: "ask", note: "SI units or astronomical?" });
      return { out, back: h.next("architect", "T-2"), line: KIND_TEXT.feedback({ id: "T-2", type: "development" }, "Developer"), note: "SI units or astronomical?" };
    },
  },
  {
    who: "created", out: "create", back: "resolved", without: ["pm", "viability"],
    async play(h) {
      const { design } = await inReview(h);
      await h.verdict("reviewer", "T-3", { type: "advance", note: "Good." });
      return { out: design, back: h.next("architect", "T-2"), line: KIND_TEXT.resolved({ id: "T-2", type: "development" }) };
    },
  },
  {
    who: "created", out: "reopen, its answer", back: "Feedback again", without: ["pm", "viability"],
    async play(h) {
      await h.designed([{ ticketType: "development", title: "Step" }]);
      await h.verdict("developer", "T-2", { type: "ask", note: "SI units or astronomical?" });
      const out = await h.verdict("architect", "T-2", { type: "reopen", note: "Astronomical units." });
      await h.verdict("developer", "T-2", { type: "ask", note: "Which epoch?" });
      return { out, back: h.next("architect", "T-2"), line: KIND_TEXT.feedback({ id: "T-2", type: "development" }, "Developer"), note: "Which epoch?" };
    },
  },
  {
    who: "created", out: "reopen from Resolved", back: "resolved again", without: ["pm", "viability"],
    async play(h) {
      await inReview(h);
      await h.verdict("reviewer", "T-3", { type: "advance" });
      const out = await h.verdict("architect", "T-2", { type: "reopen", note: "The planets are drawn inside the star." });
      await h.verdict("developer", "T-2", { type: "advance" });
      await h.verdict("reviewer", "T-4", { type: "advance" });
      return { out, back: h.next("architect", "T-2"), line: KIND_TEXT.resolved({ id: "T-2", type: "development" }) };
    },
  },
  {
    who: "created", out: "create, an issue filed", back: "resolved", without: ["pm", "viability"],
    async play(h) {
      const out = await filedFrom(h, { type: "advance" });
      return { out, back: h.next("qa", "T-3"), line: KIND_TEXT.resolved({ id: "T-3", type: "issue" }) };
    },
  },
  {
    who: "created", out: "a review that files an issue and waits for it", back: "what it waited for is in", without: ["pm", "viability"],
    async play(h) {
      await inReview(h);
      await h.verdict("reviewer", "T-3", { type: "advance" });
      const out = h.next("architect", "T-2");
      await h.as(out, { type: "create", ticketType: "issue", title: "Planets fall", working: "T-2" });
      await h.end(out);
      await h.verdict("developer", "T-4", { type: "advance" });
      await h.verdict("reviewer", "T-5", { type: "advance" });
      await h.verdict("architect", "T-4", { type: "approve" });
      return { out, back: h.next("architect", "T-2"), line: KIND_TEXT.waited({ id: "T-2" }, ["T-4"]) };
    },
  },
  {
    who: "created", out: "a review with no verdict, after the creation", back: "resolved, offered again", without: ["pm", "viability"],
    async play(h) {
      const { design } = await inReview(h);
      await h.verdict("reviewer", "T-3", { type: "advance" });
      const idle = await h.verdict("architect", "T-2");
      const back = h.next("architect", "T-2");
      assert.notEqual(back.body.session?.id, idle.run.sessions.lead);
      return { out: design, back, line: KIND_TEXT.resolved({ id: "T-2", type: "development" }) };
    },
  },
  {
    who: "created", out: "create, an idle call", back: "resolved by the person", without: ["viability"],
    async play(h) {
      const out = h.next("pm", null);
      await h.as(out, { type: "create", ticketType: "story", title: "Orbits", description: "Planets orbit a star." });
      await h.end(out);
      await h.act({ type: "move", actor: "human", ticket: "T-1", column: "resolved", revision: (await h.ticket("T-1")).revision });
      await h.settle();
      return { out, back: h.next("pm", "T-1"), line: KIND_TEXT.resolved({ id: "T-1", type: "story" }) };
    },
  },
  {
    who: "created", out: "approve, for the person to decide", back: "sent back by the person", without: ["viability"], humanInTheLoop: true,
    async play(h) {
      const created = h.next("pm", null);
      await h.as(created, { type: "create", ticketType: "story", title: "Orbits", description: "Planets orbit a star." });
      await h.end(created);
      await h.act({ type: "move", actor: "human", ticket: "T-1", column: "resolved", revision: (await h.ticket("T-1")).revision });
      await h.settle();
      const out = await h.verdict("pm", "T-1", { type: "approve" });
      // In User review the story is no longer the PM's own: it is called idle meanwhile.
      const idle = h.next("pm", null);
      await h.act({ type: "user-reject", actor: "human", ticket: "T-1", note: "The orbits are not elliptical.", revision: (await h.ticket("T-1")).revision });
      await h.end(idle);
      return { out, back: h.next("pm", "T-1"), line: KIND_TEXT.feedback({ id: "T-1", type: "story" }, "the person"), note: "The orbits are not elliptical." };
    },
  },
  {
    who: "created", out: "approve, which makes its merge ticket", back: "the merge resolved", without: ["viability"],
    async play(h) {
      const created = h.next("pm", null);
      await h.as(created, { type: "create", ticketType: "story", title: "Orbits", description: "Planets orbit a star." });
      await h.end(created);
      await h.act({ type: "move", actor: "human", ticket: "T-1", column: "resolved", revision: (await h.ticket("T-1")).revision });
      await h.act({ type: "branch", ticket: "T-1", branch: "kanban/T-1" });
      await h.settle();
      h.workspaces.fastForwardAnswer = { merged: false, reason: "main has commits that kanban/T-1 does not have." };
      const out = await h.verdict("pm", "T-1", { type: "approve" });
      h.workspaces.fastForwardAnswer = null;
      await h.verdict("merger", "T-2", { type: "advance" });
      return { out, back: h.next("pm", "T-2"), line: KIND_TEXT.merge({ id: "T-2" }, { id: "T-1", type: "story" }) };
    },
  },
];

for (const row of ROWS) {
  test(`a team that ${row.who} a ticket and let it go by ${row.out} is called on that context when it comes back: ${row.back}`, async () => {
    const h = await started({ without: row.without, humanInTheLoop: row.humanInTheLoop });
    const { out, back, line, note } = await row.play(h);
    assert.equal(back.body.board.start, "resumed");
    assert.deepEqual(back.body.session, { node: "lead", id: out.run.sessions.lead, fork: true }, "a branch of the call that let the ticket go");
    assert.ok(back.body.message.text.split("\n")[1].startsWith(line), `${back.body.message.text.split("\n")[1]}\n  should start with\n${line}`);
    if (note) assert.ok(back.body.message.text.includes(note), back.body.message.text);
  });
}

test("a ticket that comes back twice is called on the second hand-over, not the first", async () => {
  const h = await started({ without: ["pm", "viability"] });
  const { out: first, review } = await inReview(h);
  await h.as(review, { type: "ask", ticket: "T-3", note: "The step has no test." });
  await h.end(review);
  const second = await h.verdict("developer", "T-2", { type: "advance", note: "A test is in." });
  assert.notEqual(second.run.sessions.lead, first.run.sessions.lead);
  await h.verdict("reviewer", "T-4", { type: "ask", note: "The test does not run." });
  const back = h.next("developer", "T-2");
  assert.deepEqual(back.body.session, { node: "lead", id: second.run.sessions.lead, fork: true });
});

test("a call that hands nothing over saves nothing: its ticket keeps the context of the last hand-over", async () => {
  const h = await started({ without: ["pm", "viability"] });
  const { out, review } = await inReview(h);
  await h.as(review, { type: "ask", ticket: "T-3", note: "The step has no test." });
  await h.end(review);
  await h.verdict("developer", "T-2");
  assert.deepEqual((await h.ticket("T-2")).snapshots.developer, { session: out.run.sessions.lead, run: out.run.id });
});

test("a sibling's return still forks the call that created it, whatever the creator decided on another sibling", async () => {
  const h = await started({ without: ["pm", "viability", "reviewer"] });
  const design = await h.designed([{ ticketType: "development", title: "One" }, { ticketType: "development", title: "Two" }]);
  await h.verdict("developer", "T-2", { type: "ask", note: "Which units?" });
  const answer = await h.verdict("architect", "T-2", { type: "reopen", note: "Astronomical." });
  assert.notEqual(answer.run.sessions.lead, design.run.sessions.lead);
  await h.verdict("developer", "T-2", { type: "advance" });
  const review = await h.verdict("architect", "T-2", { type: "approve" });
  assert.deepEqual(review.body.session, { node: "lead", id: answer.run.sessions.lead, fork: true });
  await h.verdict("developer", "T-3", { type: "ask", note: "Which epoch?" });
  const back = h.next("architect", "T-3");
  assert.deepEqual(back.body.session, { node: "lead", id: design.run.sessions.lead, fork: true });
});
