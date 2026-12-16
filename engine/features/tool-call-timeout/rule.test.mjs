import assert from "node:assert/strict";
import { test } from "node:test";
import { budgetMs, callClock, timeoutResult, TOOL_TIMEOUT } from "./rule.mjs";

test("a call may run the smaller of the harness's limit and the tool's own", () => {
  assert.equal(budgetMs(300, undefined), 300_000);
  assert.equal(budgetMs(300, 2_000), 2_000);
  assert.equal(budgetMs(1, 60_000), 1_000);
});

test("without a harness limit the tool's own applies, and without either there is none", () => {
  assert.equal(budgetMs(null, 2_000), 2_000);
  assert.equal(budgetMs(null, undefined), null);
  assert.equal(budgetMs(undefined, undefined), null);
});

test("the timed-out result is DeepSeek Harness's error with the code TOOL_TIMEOUT", () => {
  assert.deepEqual(timeoutResult(1500), {
    content: [{ type: "text", text: "Error: tool call timed out after 1500ms" }],
    isError: true,
    error: { message: "tool call timed out after 1500ms", info: { name: "ToolTimeoutError", code: TOOL_TIMEOUT } },
  });
});

/** Timers a test moves by hand: `run(ms)` fires every timer due within `ms` from now. */
function fakeTimers() {
  let now = 0;
  let next = 1;
  const due = new Map();
  return {
    set: (fn, ms) => {
      const id = next++;
      due.set(id, { at: now + ms, fn });
      return id;
    },
    clear: (id) => due.delete(id),
    run(ms) {
      now += ms;
      for (const [id, timer] of [...due].sort((a, b) => a[1].at - b[1].at)) {
        if (timer.at > now) continue;
        due.delete(id);
        timer.fn();
      }
    },
    pending: () => due.size,
  };
}

const reason = () => Object.assign(new Error("timed out"), { code: TOOL_TIMEOUT });

test("a call's clock fires at its limit with the timeout's reason", () => {
  const timers = fakeTimers();
  const clock = callClock({ timeoutMs: 1000, reason, timers });
  timers.run(999);
  assert.equal(clock.signal.aborted, false);
  timers.run(1);
  assert.equal(clock.signal.reason.code, TOOL_TIMEOUT);
});

test("held while the call waits for its turn, the clock does not fire; when the work starts it counts the whole limit from then", () => {
  const timers = fakeTimers();
  const clock = callClock({ timeoutMs: 1000, reason, timers });
  timers.run(800);
  clock.hold();
  timers.run(60_000);
  assert.equal(clock.signal.aborted, false);
  clock.restart();
  timers.run(999);
  assert.equal(clock.signal.aborted, false);
  timers.run(1);
  assert.equal(clock.signal.reason.code, TOOL_TIMEOUT);
});

test("a caller's cancel aborts with its own reason, and a clock that fired or ended does not start again", () => {
  const upstream = new AbortController();
  const timers = fakeTimers();
  const clock = callClock({ upstream: upstream.signal, timeoutMs: 1000, reason, timers });
  upstream.abort(new Error("stopped"));
  assert.equal(clock.signal.reason.message, "stopped");
  const fired = callClock({ timeoutMs: 1000, reason, timers });
  timers.run(1000);
  fired.restart();
  assert.equal(fired.signal.reason.code, TOOL_TIMEOUT);
  const endedTimers = fakeTimers();
  const ended = callClock({ timeoutMs: 1000, reason, timers: endedTimers });
  ended.dispose();
  ended.restart();
  assert.equal(endedTimers.pending(), 0);
});
