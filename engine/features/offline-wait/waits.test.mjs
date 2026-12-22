import assert from "node:assert/strict";
import { test } from "node:test";
import { offlineText, restoredText } from "./rule.mjs";
import { createWaits } from "./waits.mjs";

const AWAY = { code: "SERVER", status: 503, message: '503: {"message":"engine is recovering; retry shortly"}' };
const REFUSED = { code: "INVALID_REQUEST", status: 400, message: "400: no such model" };
const GONE = { code: "TRANSPORT", message: "The provider could not be reached." };

/** Let what is due run, and what follows from it. */
const settle = () => new Promise((resolve) => setImmediate(resolve));

/** Waits on a clock the test moves, with what they recorded and told. */
function open(t, { minutes = null, reach = () => null } = {}) {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const records = [];
  const notices = [];
  const lifetime = new AbortController();
  const waits = createWaits({ minutes, reach, record: (session, data) => records.push([session.id, data]), notice: (level, text) => notices.push(text), lifetime: lifetime.signal });
  /** A requester, whose failures come one after the other. */
  const asker = (key, who = key) => {
    const stop = new AbortController();
    return { stop, fail: (failure) => waits.onFailure({ key, session: { id: "s" }, who, place: { request: key }, provider: "local", model: "small", failure, signal: stop.signal }) };
  };
  const pass = async (ms) => {
    t.mock.timers.tick(ms);
    await settle();
  };
  return { ...waits, asker, records, notices, lifetime, pass };
}

/** Whether a promise is still open. */
const isOpen = async (promise) => (await Promise.race([promise, settle().then(() => "open")])) === "open";

test("a request whose provider does not serve is sent again after 3 s, then 6 s, as one wait that says who waited", async (t) => {
  const w = open(t);
  const planner = w.asker("r1", "the planner of coder-1");
  const first = planner.fail(AWAY);
  await w.pass(2_999);
  assert.equal(await isOpen(first), true);
  await w.pass(1);
  assert.equal(await first, "retry");
  const second = planner.fail(AWAY);
  await w.pass(5_999);
  assert.equal(await isOpen(second), true);
  await w.pass(1);
  assert.equal(await second, "retry");
  w.restored("r1");
  assert.deepEqual(w.records.map(([, data]) => [data.state, data.who, data.request, data.waitedMs]), [["offline", "the planner of coder-1", "r1", undefined], ["restored", "the planner of coder-1", "r1", 9_000]]);
  assert.deepEqual(w.notices, [offlineText("small", "not-serving"), restoredText("small")]);
});

test("two requesters in the same outage are told of once, and the first that goes through sends the other at once", async (t) => {
  const w = open(t);
  const [lead, coder] = [w.asker("lead"), w.asker("coder-1")];
  const one = lead.fail(AWAY);
  await w.pass(1_000);
  const two = coder.fail(AWAY);
  await w.pass(2_000);
  assert.equal(await one, "retry");
  assert.equal(await isOpen(two), true);
  w.restored("lead");
  assert.equal(await two, "retry", "a second before its time");
  w.restored("coder-1");
  assert.deepEqual(w.notices, [offlineText("small", "not-serving"), restoredText("small")]);
  assert.deepEqual(w.records.map(([, data]) => [data.who, data.state]), [["lead", "offline"], ["coder-1", "offline"], ["lead", "restored"], ["coder-1", "restored"]]);
});

test("an answer of before the outage ended, on its way when it did, is no new outage", async (t) => {
  const w = open(t);
  const [lead, coder] = [w.asker("lead"), w.asker("coder-1")];
  const both = [lead.fail(AWAY), coder.fail(AWAY)];
  await w.pass(3_000);
  assert.deepEqual(await Promise.all(both), ["retry", "retry"]);
  w.restored("lead");
  assert.equal(await coder.fail(AWAY), "retry");
  assert.equal(w.notices.length, 2);
  const again = coder.fail(AWAY);
  await settle();
  assert.equal(w.notices.length, 3, "one that fails after it is");
  await w.pass(3_000);
  assert.equal(await again, "retry");
});

test("a request the provider refuses is passed on, and ends the wait it was in", async (t) => {
  const w = open(t);
  const planner = w.asker("r1");
  assert.equal(await planner.fail(REFUSED), "pass");
  assert.deepEqual(w.records, []);
  const waiting = planner.fail(AWAY);
  await w.pass(3_000);
  assert.equal(await waiting, "retry");
  assert.equal(await planner.fail(REFUSED), "pass");
  assert.equal(w.records.at(-1)[1].state, "restored");
});

test("a stop of who asks, or of the node, ends the wait at once, and nobody is told that the provider is back", async (t) => {
  const w = open(t);
  const one = w.asker("r1");
  const waiting = one.fail(AWAY);
  await settle();
  one.stop.abort();
  assert.equal(await waiting, "stopped");
  w.drop("r1");
  const other = w.asker("r2").fail(AWAY);
  await settle();
  w.lifetime.abort();
  assert.equal(await other, "stopped");
  assert.equal(w.notices.filter((text) => text === restoredText("small")).length, 0);
});

test("with the wait off a failure is passed on; with its minutes spent the wait expires", async (t) => {
  const off = open(t, { minutes: 0 });
  assert.equal(await off.asker("r1").fail(AWAY), "pass");
  assert.deepEqual([off.records, off.notices], [[], []]);
  t.mock.timers.reset();
  const w = open(t, { minutes: 1 });
  const planner = w.asker("r1");
  let outcome = "retry";
  for (let sent = 0; sent < 20 && outcome === "retry"; sent += 1) {
    const waiting = planner.fail(AWAY);
    await w.pass(30_000);
    outcome = await waiting;
  }
  assert.equal(outcome, "expired");
  assert.deepEqual(w.records.map(([, data]) => data.state), ["offline", "expired"]);
});

test("an unreachable host is probed, and the request is sent again when it answers", async (t) => {
  let up = false;
  const w = open(t, { reach: () => async () => ({ reachable: up, reason: "refused" }) });
  const waiting = w.asker("r1").fail(GONE);
  await settle();
  await w.pass(3_000);
  assert.equal(await isOpen(waiting), true);
  up = true;
  await w.pass(3_000);
  assert.equal(await waiting, "retry");
  assert.equal(await w.asker("r2").fail(GONE), "pass", "a host that answers the first probe is not away");
});
