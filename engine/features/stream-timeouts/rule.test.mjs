import assert from "node:assert/strict";
import { test } from "node:test";
import { problemsOfFeature } from "../../definition/options.mjs";
import { idleTimeout, firstByteTimeout } from "../../gateway/errors.mjs";
import feature, { PLUGIN } from "./feature.mjs";
import { decideStall, gatewayTimeouts, isFirstTokenTimeout, isStall } from "./rule.mjs";

test("the feature is a sound declaration", () => {
  assert.deepEqual(problemsOfFeature(feature), []);
});

test("the options in seconds become the gateway's time-outs in milliseconds, null for no limit", () => {
  assert.deepEqual(gatewayTimeouts({ firstTokenTimeout: 1200, stallTimeout: 120 }), { firstByteTimeoutMs: 1_200_000, idleTimeoutMs: 120_000 });
  assert.deepEqual(gatewayTimeouts({ firstTokenTimeout: null, stallTimeout: null }), { firstByteTimeoutMs: null, idleTimeoutMs: null });
  const out = feature.compile({ options: { firstTokenTimeout: 300, stallTimeout: null, stallRetries: 5 } });
  assert.deepEqual(out.timeouts, { firstByteTimeoutMs: 300_000, idleTimeoutMs: null });
  assert.deepEqual(out.root, [{ id: "littlewhale-stream-timeouts", name: PLUGIN, config: { stallRetries: 5 } }]);
});

test("a stall is the gateway's idle text or the adapter's idle code; a late start is told apart", () => {
  const idle = JSON.stringify(idleTimeout(1000).body ?? idleTimeout(1000));
  const first = JSON.stringify(firstByteTimeout(1000).body ?? firstByteTimeout(1000));
  assert.equal(isStall({ code: "SERVER", message: idle }), true);
  assert.equal(isStall({ code: "STREAM_IDLE_TIMEOUT", message: "" }), true);
  assert.equal(isStall({ code: "SERVER", message: first }), false);
  assert.equal(isFirstTokenTimeout({ message: first }), true);
  assert.equal(isFirstTokenTimeout({ message: idle }), false);
});

test("a stall is retried until stallRetries, with no limit for null", () => {
  assert.deepEqual(decideStall({ retries: 0, stallRetries: 2 }), { kind: "retry" });
  assert.deepEqual(decideStall({ retries: 2, stallRetries: 2 }), { kind: "give-up", reason: "the stalled answer was retried 2 times" });
  assert.deepEqual(decideStall({ retries: 0, stallRetries: 0 }), { kind: "give-up", reason: "stalled answers are not retried" });
  assert.deepEqual(decideStall({ retries: 99, stallRetries: null }), { kind: "retry" });
});
