import assert from "node:assert/strict";
import { test } from "node:test";
import { applySplice, createSendLedger, KEPT_TURNS } from "./sends.mjs";

const spliced = (target, start, removedCount, inserted = [], outcome) => ({
  type: "agent/inbox/spliced",
  data: { target, start, ...(removedCount ? { removedCount } : {}), inserted: inserted.map((id) => ({ id })), ...(outcome ? { outcome } : {}) },
});
const turnStart = (turn) => ({ type: "turn/start", data: { turn } });
const turnEnd = (turn, kind = "completed") => ({ type: "turn/end", data: { turn, reason: { kind } } });
const said = (text) => ({ type: "assistant/message", data: { message: { content: [{ type: "text", text }] } } });

/** A send that records what settled it. */
function send() {
  const value = { messageId: null, interrupted: false, outcomes: [] };
  value.settle = (outcome) => value.outcomes.push(outcome);
  return value;
}

test("a splice removes and inserts at its start, clamped to the list", () => {
  const list = ["a", "b", "c"];
  assert.deepEqual(applySplice(list, { start: 1, removedCount: 1, inserted: [{ id: "x" }] }), ["b"]);
  assert.deepEqual(list, ["a", "x", "c"]);
  applySplice(list, { start: 99, inserted: [{ id: "y" }] });
  assert.deepEqual(list, ["a", "x", "c", "y"]);
});

test("a send is answered by the turn that claimed its message, with that turn's events", () => {
  const ledger = createSendLedger();
  const one = send();
  ledger.add(one);
  ledger.acknowledge(one, "m1");
  ledger.event(spliced("next-turn", 0, 0, ["m1"]));
  assert.equal(ledger.received(one), true);
  ledger.event(turnStart(1));
  ledger.event(spliced("next-turn", 0, 1));
  ledger.event(said("Hello."));
  assert.deepEqual(one.outcomes, []);
  ledger.event(turnEnd(1));
  assert.equal(one.outcomes.length, 1);
  assert.equal(one.outcomes[0].kind, "turn");
  assert.deepEqual(one.outcomes[0].events.map((event) => event.type), ["turn/start", "agent/inbox/spliced", "assistant/message", "turn/end"]);
  assert.deepEqual(ledger.pending(), []);
});

test("two queued messages are answered by their own turns, not by the first", () => {
  const ledger = createSendLedger();
  const [one, two] = [send(), send()];
  ledger.add(one);
  ledger.add(two);
  ledger.acknowledge(one, "m1");
  ledger.event(spliced("next-turn", 0, 0, ["m1"]));
  ledger.event(turnStart(1));
  ledger.event(spliced("next-turn", 0, 1));
  ledger.acknowledge(two, "m2");
  ledger.event(spliced("next-turn", 0, 0, ["m2"]));
  ledger.event(said("First."));
  ledger.event(turnEnd(1));
  assert.equal(one.outcomes.length, 1);
  assert.equal(two.outcomes.length, 0);
  ledger.event(turnStart(2));
  ledger.event(spliced("next-turn", 0, 1));
  ledger.event(said("Second."));
  ledger.event(turnEnd(2));
  assert.equal(two.outcomes[0].events.at(-2).data.message.content[0].text, "Second.");
});

test("a message moved to the current turn's next step is answered by that turn", () => {
  const ledger = createSendLedger();
  const [one, two] = [send(), send()];
  ledger.add(one);
  ledger.add(two);
  ledger.acknowledge(one, "m1");
  ledger.event(spliced("next-turn", 0, 0, ["m1"]));
  ledger.event(turnStart(1));
  ledger.event(spliced("next-turn", 0, 1));
  ledger.acknowledge(two, "m2");
  ledger.event(spliced("next-turn", 0, 0, ["m2"]));
  ledger.event(spliced("next-turn", 0, 1, [], "canceled"));
  ledger.event(spliced("next-step", 0, 0, ["m2"]));
  ledger.event(spliced("next-step", 0, 1));
  ledger.event(turnEnd(1));
  assert.equal(one.outcomes.length, 1);
  assert.equal(two.outcomes.length, 1);
});

test("a message taken out of the queue without a turn is settled as removed once the lead is idle", () => {
  const ledger = createSendLedger();
  const [kept, dropped] = [send(), send()];
  ledger.add(kept);
  ledger.add(dropped);
  ledger.acknowledge(kept, "k");
  ledger.acknowledge(dropped, "d");
  ledger.event(spliced("next-turn", 0, 0, ["k"]));
  ledger.event(spliced("next-turn", 1, 0, ["d"]));
  ledger.event(spliced("next-turn", 1, 1, [], "canceled"));
  ledger.idle();
  assert.deepEqual(dropped.outcomes, [{ kind: "removed" }]);
  assert.deepEqual(kept.outcomes, []);
});

test("a send acknowledged after its turn ended is answered at once from the kept turn", () => {
  const ledger = createSendLedger();
  const late = send();
  ledger.add(late);
  ledger.event(spliced("next-turn", 0, 0, ["m"]));
  ledger.event(turnStart(1));
  ledger.event(spliced("next-turn", 0, 1));
  ledger.event(turnEnd(1));
  ledger.acknowledge(late, "m");
  assert.equal(late.outcomes[0].kind, "turn");
});

test("only the last turns are kept for late acknowledgements", () => {
  const ledger = createSendLedger();
  for (let turn = 1; turn <= KEPT_TURNS + 2; turn++) {
    ledger.event(spliced("next-turn", 0, 0, [`m${turn}`]));
    ledger.event(turnStart(turn));
    ledger.event(spliced("next-turn", 0, 1));
    ledger.event(turnEnd(turn));
  }
  const first = send();
  ledger.add(first);
  ledger.acknowledge(first, "m1");
  assert.deepEqual(first.outcomes, []);
  const last = send();
  ledger.add(last);
  ledger.acknowledge(last, `m${KEPT_TURNS + 2}`);
  assert.equal(last.outcomes.length, 1);
});

const goesOn = { type: "plugin:littlewhale/a-feature", data: { turnContinues: true } };

test("a turn whose work goes on in the next one is answered by that one, with the events of both", () => {
  const ledger = createSendLedger();
  const one = send();
  ledger.add(one);
  ledger.acknowledge(one, "m1");
  ledger.event(spliced("next-turn", 0, 0, ["m1"]));
  ledger.event(turnStart(1));
  ledger.event(spliced("next-turn", 0, 1));
  for (const event of [said("I will wri"), goesOn, turnEnd(1, "max-tokens")]) ledger.event(event);
  assert.deepEqual(one.outcomes, []);
  for (const event of [turnStart(2), said("Written."), turnEnd(2)]) ledger.event(event);
  assert.equal(one.outcomes.length, 1);
  assert.deepEqual(one.outcomes[0].events.filter((event) => event.type === "turn/end").map((event) => event.data.turn), [1, 2]);
  ledger.idle();
  assert.equal(one.outcomes.length, 1);
});

test("a turn whose work was to go on, but whose next turn never starts, answers once the lead is idle", () => {
  const ledger = createSendLedger();
  const one = send();
  ledger.add(one);
  ledger.acknowledge(one, "m1");
  ledger.event(spliced("next-turn", 0, 0, ["m1"]));
  ledger.event(turnStart(1));
  ledger.event(spliced("next-turn", 0, 1));
  for (const event of [goesOn, turnEnd(1, "max-tokens")]) ledger.event(event);
  ledger.idle();
  assert.equal(one.outcomes[0].kind, "turn");
});
