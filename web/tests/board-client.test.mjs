// The Kanban windows' requests (board-client.js), with a stubbed fetch and fake timers: the tickets route is polled
// with its signature, an unchanged answer redraws only when the pump changed, an answer older than a newer request
// is dropped, a watch that stopped asks nothing more, and deleting a board tells every window.
import assert from "node:assert/strict";
import { afterEach, beforeEach, mock, test } from "node:test";

const events = [];
globalThis.document ??= { dispatchEvent: (event) => events.push(event) };
const { deleteBoard, refreshBoard, watchBoard } = await import("../public/board-client.js");

const BOARD = { id: "b1", name: "Dev" };
const state = (n) => ({ paused: false, tickets: [{ id: `T-${n}` }] });
let requests;
let answer; // (method, url) => { status, body } or a promise of one

function respond(status, body) {
  return { ok: status < 400, status, json: async () => body };
}

beforeEach(() => {
  mock.timers.enable({ apis: ["setTimeout"] });
  requests = [];
  events.length = 0;
  globalThis.fetch = async (url, init) => {
    requests.push(`${init.method} ${url}`);
    const { status, body } = await answer(init.method, url);
    return respond(status, body);
  };
});
afterEach(() => mock.timers.reset());

const settle = () => new Promise((resolve) => setImmediate(resolve));

test("the tickets route is asked with the signature of the last answer, and the board is read with each change", async () => {
  answer = (method, url) => (url.includes("/tickets") ? { status: 200, body: { signature: "s1", state: state(1) } } : { status: 200, body: BOARD });
  const seen = [];
  const stop = watchBoard("b1", (view) => seen.push(view));
  await settle();
  assert.deepEqual(requests, ["GET /api/boards/b1/tickets", "GET /api/boards/b1"]);
  assert.deepEqual(seen, [{ board: BOARD, state: state(1), pump: null }]);
  answer = () => ({ status: 200, body: { unchanged: true, signature: "s1" } });
  mock.timers.tick(3000);
  await settle();
  assert.equal(requests.at(-1), "GET /api/boards/b1/tickets?signature=s1");
  assert.equal(seen.length, 1, "an unchanged answer draws nothing");
  stop();
  mock.timers.tick(10000);
  await settle();
  assert.equal(requests.length, 3, "a watch that stopped asks nothing more");
});

test("an unchanged answer whose pump changed draws again, with the board and state it had", async () => {
  const pump = { running: null, waiting: null, paused: false, problem: null };
  answer = (method, url) => (url.includes("/tickets") ? { status: 200, body: { signature: "s1", state: state(1), pump } } : { status: 200, body: BOARD });
  const seen = [];
  const stop = watchBoard("b2", (view) => seen.push(view));
  await settle();
  const running = { ...pump, running: { run: "r1", ticket: "T-1", actor: "developer" } };
  answer = () => ({ status: 200, body: { unchanged: true, signature: "s1", pump: running } });
  mock.timers.tick(3000);
  await settle();
  assert.deepEqual(seen.at(-1), { board: BOARD, state: state(1), pump: running });
  mock.timers.tick(3000);
  await settle();
  assert.equal(seen.length, 2, "the same pump again draws nothing");
  stop();
});

test("a refresh that answers before an older poll wins: the older answer is dropped", async () => {
  let release;
  let first = true;
  answer = (method, url) => {
    if (!url.includes("/tickets")) return { status: 200, body: BOARD };
    if (first) {
      first = false;
      return new Promise((resolve) => (release = () => resolve({ status: 200, body: { signature: "old", state: state(1) } })));
    }
    return { status: 200, body: { signature: "new", state: state(2) } };
  };
  const seen = [];
  const stop = watchBoard("b3", (view) => seen.push(view));
  await settle();
  refreshBoard("b3");
  await settle();
  release();
  await settle();
  assert.deepEqual(seen.map((view) => view.state.tickets[0].id), ["T-2"]);
  stop();
});

test("a board that cannot be read is said, and asked again without a signature", async () => {
  answer = () => ({ status: 404, body: { error: "No such board." } });
  const seen = [];
  const stop = watchBoard("b4", (view) => seen.push(view));
  await settle();
  assert.deepEqual(seen, [{ error: "No such board." }]);
  mock.timers.tick(3000);
  await settle();
  assert.equal(requests.at(-1), "GET /api/boards/b4/tickets");
  stop();
});

test("deleting a board tells the windows: boards-changed, and board-deleted with its id; a failure is a sentence", async () => {
  answer = () => ({ status: 200, body: {} });
  assert.equal(await deleteBoard("b5"), null);
  assert.deepEqual(requests, ["DELETE /api/boards/b5"]);
  assert.deepEqual(events.map((event) => [event.type, event.detail?.id]), [["boards-changed", undefined], ["board-deleted", "b5"]]);
  events.length = 0;
  answer = () => ({ status: 409, body: { error: "A team is working on it." } });
  assert.equal(await deleteBoard("b5"), "A team is working on it.");
  assert.equal(events.length, 0);
});
