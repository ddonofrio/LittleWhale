import assert from "node:assert/strict";
import { test } from "node:test";
import { healthReport, rowId, STATE } from "./health.mjs";

const view = (id, state, extra = {}) => ({ id, disabled: false, state, error: null, missing: [], ...extra });
const expected = { rows: ["bridge", "feature-row"], presets: ["lw-lead"] };

test("a runtime whose rows are all active is healthy", () => {
  assert.deepEqual(healthReport([view("bridge", STATE.ACTIVE), view("feature-row", STATE.ACTIVE), view("sessions", STATE.ACTIVE)], expected), { ok: true, rows: [], pending: [] });
});

test("a failed row anywhere is reported with its error", () => {
  const report = healthReport([view("bridge", STATE.ACTIVE), view("feature-row", STATE.ACTIVE), view("platform", STATE.FAILED, { error: "boom" })], expected);
  assert.equal(report.ok, false);
  assert.deepEqual(report.rows, [{ id: "platform", state: "failed", error: "boom" }]);
});

test("an engine row waiting for a missing service is reported naming it", () => {
  const report = healthReport([view("bridge", STATE.ACTIVE), view("feature-row", STATE.PENDING, { missing: ["nothing"] })], expected);
  assert.deepEqual(report.rows, [{ id: "feature-row", state: "pending", error: "It waits for the service nothing, which nothing provides." }]);
  assert.equal(report.ok, false);
});

test("an engine row still loading keeps the report pending, not failed", () => {
  const report = healthReport([view("bridge", STATE.ACTIVE), view("feature-row", STATE.LOADING)], expected);
  assert.deepEqual(report, { ok: false, rows: [], pending: ["feature-row"] });
});

test("disabled rows and platform rows waiting on optional services are not reported", () => {
  const rows = [view("bridge", STATE.ACTIVE), view("feature-row", STATE.ACTIVE), { ...view("tool-bash", STATE.PENDING, { missing: ["x"] }), disabled: true }, view("platform", STATE.PENDING, { missing: ["x"] })];
  assert.equal(healthReport(rows, expected).ok, true);
});

test("a missing engine row and a broken or unregistered preset are reported", () => {
  const report = healthReport([view("bridge", STATE.ACTIVE)], { ...expected, presets: ["lw-lead", "lw-other"], broken: { "lw-lead": "tool-x: failed\ntool-y: pending" }, known: ["lw-lead"] });
  assert.deepEqual(report.rows, [
    { id: "feature-row", state: "missing", error: "The runtime did not load this row." },
    { id: "preset:lw-lead", state: "failed", error: "The agent preset lw-lead is broken: tool-x: failed; tool-y: pending" },
    { id: "preset:lw-other", state: "missing", error: "The agent preset lw-other is not registered." },
  ]);
});

test("a row nested in an engine row's group counts as the engine's", () => {
  const report = healthReport([view("bridge", STATE.ACTIVE), view("feature-row", STATE.ACTIVE), view("feature-row:inner", STATE.PENDING, { missing: ["svc"] })], expected);
  assert.equal(report.rows[0].id, "feature-row:inner");
});

test("a loader entry's id drops the root group's prefix", () => {
  assert.equal(rowId({ id: "include:littlewhale-bridge" }), "littlewhale-bridge");
  assert.equal(rowId({ options: { id: "x" } }), "x");
});
