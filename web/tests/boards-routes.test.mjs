// The boards' routes (web/boards-api.mjs) as the server serves them, on a temporary home folder and a free port.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { defaultBoard } from "../public/board.js";

let home;
let server;
let base;

/** A port no one listens on now. */
const freePort = () =>
  new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });

before(async () => {
  home = await mkdtemp(join(tmpdir(), "littlewhale-boards-routes-"));
  const port = await freePort();
  base = `http://127.0.0.1:${port}`;
  server = spawn(process.execPath, [fileURLToPath(new URL("../server.mjs", import.meta.url))], {
    env: { ...process.env, PORT: String(port), HOST: "127.0.0.1", LITTLEWHALE_HOME: home },
    stdio: ["ignore", "pipe", "inherit"],
  });
  await new Promise((resolve, reject) => {
    server.stdout.once("data", resolve);
    server.once("exit", () => reject(new Error("The server did not start.")));
  });
});

after(async () => {
  server.kill();
  await new Promise((resolve) => server.once("exit", resolve));
  await rm(home, { recursive: true, force: true });
});

async function call(method, path, body) {
  const response = await fetch(base + path, { method, headers: body === undefined ? {} : { "content-type": "application/json" }, body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body) });
  return { status: response.status, body: await response.json() };
}

/** The user's boards, without the predefined ones. */
const ownBoards = async () => (await call("GET", "/api/boards")).body.boards.filter((board) => !board.builtin);

/** A board whose teams run workflows that exist: the first predefined workflow. */
async function definition() {
  const workflowId = (await call("GET", "/api/workflows")).body.workflows[0].id;
  const board = defaultBoard();
  board.name = "My board";
  board.actors = board.actors.map((actor) => (actor.kind === "team" ? { ...actor, workflowId } : actor));
  return board;
}

test("boards are added, read, changed, listed with a summary, and deleted with their folder", async () => {
  const board = await definition();
  const added = await call("POST", "/api/boards", { ...board, id: "ignored" });
  assert.equal(added.status, 201);
  const id = added.body.id;
  assert.match(id, /^[a-f0-9-]{36}$/);
  assert.equal(added.body.name, "My board");

  const missing = await call("POST", "/api/boards", { ...board, actors: board.actors.map((actor) => (actor.id === "developer" ? { ...actor, workflowId: "no-such-workflow" } : actor)) });
  assert.equal(missing.status, 400);
  assert.ok(missing.body.problems.some((problem) => problem.includes("no-such-workflow")));
  assert.equal((await call("POST", "/api/boards", { columns: "none" })).status, 400);
  assert.equal((await call("POST", "/api/boards", "x".repeat(300 * 1024))).status, 400);

  assert.equal((await call("GET", `/api/boards/${id}`)).body.name, "My board");
  assert.equal((await call("GET", "/api/boards/00000000-0000-4000-8000-000000000000")).status, 404);
  const renamed = await call("PUT", `/api/boards/${id}`, { ...board, name: "Renamed" });
  assert.equal(renamed.status, 200);
  assert.equal(renamed.body.id, id);

  const created = await call("POST", `/api/boards/${id}/actions`, { action: "create", ticketType: "story", title: "A story", description: "Its text.", column: "backlog" });
  assert.equal(created.status, 200);
  const listed = (await ownBoards()).find((item) => item.id === id);
  assert.equal(listed.name, "Renamed");
  assert.equal(listed.summary.tickets, 1);
  assert.equal(listed.summary.columns.backlog, 1);
  assert.equal(listed.summary.paused, true, "a board begins paused, until the person starts it");
  assert.equal(listed.summary.started, false);

  const settings = await call("PUT", `/api/boards/${id}/settings`, { settings: { reviewLimit: 3 }, source: { folder: "/tmp/somewhere" } });
  assert.equal(settings.status, 200);
  assert.equal((await call("GET", `/api/boards/${id}`)).body.settings.reviewLimit, 3);

  assert.ok(await stat(join(home, "boards", id, "state.json")));
  assert.equal((await call("DELETE", `/api/boards/${id}`)).status, 200);
  await assert.rejects(stat(join(home, "boards", id)), { code: "ENOENT" });
  assert.equal((await ownBoards()).length, 0);
  assert.equal((await call("DELETE", `/api/boards/${id}`)).status, 404);
});

test("the person's actions: the actor is always the human, the revision is required, a stale one answers the ticket", async () => {
  const id = (await call("POST", "/api/boards", await definition())).body.id;
  const created = await call("POST", `/api/boards/${id}/actions`, { action: "create", ticketType: "story", title: "Story", column: "backlog", actor: "developer" });
  assert.equal(created.body.state.tickets[0].creator, "human");

  const first = await call("GET", `/api/boards/${id}/tickets`);
  assert.equal(first.status, 200);
  assert.equal(first.body.state.tickets.length, 1);
  assert.equal(typeof first.body.signature, "string");
  assert.deepEqual((await call("GET", `/api/boards/${id}/tickets?signature=${encodeURIComponent(first.body.signature)}`)).body, { unchanged: true, signature: first.body.signature });

  assert.equal((await call("POST", `/api/boards/${id}/actions`, { action: "move", ticket: "T-1", column: "todo" })).status, 400, "no revision");
  assert.equal((await call("POST", `/api/boards/${id}/actions`, { action: "take", ticket: "T-1", revision: 0 })).status, 400, "a system action");
  assert.equal((await call("POST", `/api/boards/${id}/actions`, { action: "move", ticket: "T-1", column: "refinement", revision: 1 })).status, 200);
  const stale = await call("POST", `/api/boards/${id}/actions`, { action: "move", ticket: "T-1", column: "todo", revision: 1 });
  assert.equal(stale.status, 409);
  assert.match(stale.body.refusal, /changed since you read it/);
  assert.equal(stale.body.ticket.column, "refinement");
  assert.equal(stale.body.ticket.revision, 2);

  const second = await call("GET", `/api/boards/${id}/tickets?signature=${encodeURIComponent(first.body.signature)}`);
  assert.notEqual(second.body.signature, first.body.signature);
  assert.equal(second.body.state.tickets[0].column, "refinement");

  const ticket = await call("GET", `/api/boards/${id}/tickets/T-1`);
  assert.equal(ticket.status, 200);
  assert.equal(ticket.body.ticket.title, "Story");
  assert.ok(Array.isArray(ticket.body.ticket.notes));
  assert.ok(ticket.body.allowed.includes("cancel"));
  assert.equal((await call("GET", `/api/boards/${id}/tickets/T-9`)).status, 404);
  assert.equal((await call("GET", `/api/boards/${id}/tickets/..%2Fstate`)).status, 404);
  assert.equal((await call("POST", `/api/boards/${id}/actions`, { action: "note", ticket: "T-1", revision: 2, note: "y".repeat(70 * 1024) })).status, 400);
});

test("a board is started, paused, and resumed, and the signature follows", async () => {
  const id = (await call("POST", "/api/boards", await definition())).body.id;
  const before = (await call("GET", `/api/boards/${id}/tickets`)).body.signature;
  assert.equal((await call("POST", `/api/boards/${id}/resume`)).body.paused, false, "started");
  const started = await call("GET", `/api/boards/${id}/tickets`);
  assert.equal(started.body.state.paused, false);
  assert.notEqual(started.body.signature, before);
  assert.equal((await call("POST", `/api/boards/${id}/pause`)).body.paused, true);
  const paused = await call("GET", `/api/boards/${id}/tickets`);
  assert.equal(paused.body.state.paused, true);
  assert.notEqual(paused.body.signature, started.body.signature);
  assert.equal((await ownBoards()).find((board) => board.id === id).summary.paused, true);
  assert.equal((await call("POST", `/api/boards/${id}/resume`)).body.paused, false);
  assert.equal((await call("POST", "/api/boards/00000000-0000-4000-8000-000000000000/pause")).status, 404);
});

test("a copy of a board starts with no tickets, and a reset removes every board", async () => {
  const id = (await call("POST", "/api/boards", await definition())).body.id;
  await call("POST", `/api/boards/${id}/actions`, { action: "create", ticketType: "story", title: "Story", column: "backlog" });
  await call("PUT", `/api/boards/${id}/settings`, { settings: { reviewLimit: 4 } });
  const copy = await call("POST", "/api/boards", { copyOf: id });
  assert.equal(copy.status, 201);
  assert.equal(copy.body.settings.reviewLimit, 4);
  assert.equal((await call("GET", `/api/boards/${copy.body.id}/tickets`)).body.state.tickets.length, 0);
  assert.equal((await call("POST", "/api/boards", { copyOf: "00000000-0000-4000-8000-000000000000" })).status, 404);

  // A board working in a repository, with a work folder open in it: a linked worktree whose record the repository keeps.
  const { execFileSync } = await import("node:child_process");
  const { mkdir, realpath, writeFile } = await import("node:fs/promises");
  const { workspaces } = await import("../board-workspaces.mjs");
  const env = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_AUTHOR_NAME: "Pat", GIT_AUTHOR_EMAIL: "pat@example.com", GIT_COMMITTER_NAME: "Pat", GIT_COMMITTER_EMAIL: "pat@example.com" };
  const git = (cwd, ...args) => execFileSync("git", args, { cwd, env, encoding: "utf8" }).trim();
  const worktrees = (cwd) => git(cwd, "worktree", "list", "--porcelain").split("\n").filter((line) => line.startsWith("worktree ")).length;
  const directory = join(await realpath(await mkdtemp(join(tmpdir(), "littlewhale-reset-project-"))), "project");
  await mkdir(directory);
  try {
    git(directory, "init", "--quiet", "--initial-branch=main");
    await writeFile(join(directory, "a.txt"), "a\n");
    git(directory, "add", "--all");
    git(directory, "commit", "--quiet", "-m", "First");
    assert.equal((await call("PUT", `/api/boards/${id}/settings`, { source: { folder: directory } })).status, 200);
    const opened = await workspaces({ home, identity: { name: "Pat", email: "pat@example.com" } }).open(directory, { boardId: id, ticket: { id: "T-2", title: "Task" }, parentBranch: "main" });
    assert.equal(opened.error, undefined, opened.error);
    assert.equal(worktrees(directory), 2);

    assert.equal((await call("POST", "/api/reset", {})).status, 200);
    assert.equal((await ownBoards()).length, 0);
    await assert.rejects(stat(join(home, "boards")), { code: "ENOENT" });
    await assert.rejects(readFile(join(home, "boards.json")), { code: "ENOENT" });
    assert.equal(worktrees(directory), 1, "the reset closed the work folder through git before deleting it");
  } finally {
    await rm(dirname(directory), { recursive: true, force: true });
  }
});
