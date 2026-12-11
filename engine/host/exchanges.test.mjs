import assert from "node:assert/strict";
import { test } from "node:test";
import { createExchangeLedger } from "./exchanges.mjs";

/** A clock whose timers run only when the test says. */
function manualClock() {
  let time = 0;
  const timers = new Set();
  return {
    now: () => time,
    setTimeout(callback, ms) {
      const timer = { callback, at: time + ms };
      timers.add(timer);
      return timer;
    },
    clearTimeout: (timer) => timers.delete(timer),
    advance(ms) {
      time += ms;
      for (const timer of [...timers]) if (timer.at <= time) {
        timers.delete(timer);
        timer.callback();
      }
    },
  };
}

const summary = (id, usage = { prompt_tokens: 3 }) => ({ fields: { usageId: id }, usage, route: "p", model: "m", status: 200, purpose: null });

test("a report that arrived is taken once, by its id", async () => {
  const ledger = createExchangeLedger({ field: "usageId" });
  ledger.record(summary("a"));
  assert.deepEqual(await ledger.take({ id: "a" }), { usage: { prompt_tokens: 3 }, route: "p", model: "m", status: 200, purpose: null });
  assert.equal(await ledger.take({ id: "a", wait: false }), null);
});

test("a report asked for before it arrives answers when it arrives", async () => {
  const clock = manualClock();
  const ledger = createExchangeLedger({ field: "usageId", ...clock });
  const taken = ledger.take({ id: "b" });
  ledger.record(summary("b", { cost: 1 }));
  assert.deepEqual((await taken).usage, { cost: 1 });
  assert.deepEqual(ledger.size(), { reports: 0, waiting: 0 });
});

test("a report that never arrives answers null after the wait", async () => {
  const clock = manualClock();
  const ledger = createExchangeLedger({ field: "usageId", waitMs: 100, ...clock });
  const taken = ledger.take({ id: "c" });
  clock.advance(100);
  assert.equal(await taken, null);
});

test("a summary without the id is not kept, and an old report is dropped", () => {
  const clock = manualClock();
  const ledger = createExchangeLedger({ field: "usageId", keepMs: 10, ...clock });
  ledger.record({ fields: {}, usage: {} });
  ledger.record(summary("old"));
  clock.advance(11);
  ledger.record(summary("new"));
  assert.deepEqual(ledger.size(), { reports: 1, waiting: 0 });
});

test("closing answers every waiting asker with null", async () => {
  const ledger = createExchangeLedger({ field: "usageId", ...manualClock() });
  const taken = ledger.take({ id: "d" });
  ledger.close();
  assert.equal(await taken, null);
});
