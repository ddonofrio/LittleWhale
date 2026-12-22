// The tuning report of Mini Coder's acceptance test (e2e/mini-coder-report.mjs), and the rule by which its probe of a
// game says that the keys did something (e2e/play-probe.mjs), as plain functions.
import assert from "node:assert/strict";
import { test } from "node:test";
import { duration, tuningReport } from "./e2e/mini-coder-report.mjs";
import { keysAnswered } from "./e2e/play-probe.mjs";
import { traceLine } from "../trace-log.mjs";

const seen = { checks: [{ name: "it opens", ok: true, detail: "" }], modelId: "small", run: { sessions: { coder: "lead" }, messages: [] }, sentAt: 0, waited: 1000, folder: "/env", logs: "/logs", screenshot: null };
const event = (sessionId, time, type, data) => ({ sessionId, type, seq: time, time, data });

test("a duration is said as a person says it", () => {
  assert.deepEqual([340, 7200, 59_990, 185_000, undefined].map(duration), ["340 ms", "7.2 s", "1 min 00 s", "3 min 05 s", "?"]);
});

test("the trouble of every agent is told in the order it came, with its reason", () => {
  const events = [
    event("lead", 1000, "turn/start", {}),
    event("child", 2000, "littlewhale/agent", { agentId: "b", name: "Mini Builder", parent: "lead" }),
    event("child", 3000, "tool/call", { callId: "1", name: "edit", arguments: `{"file_path":"/env/a.html","old_string":"x"}` }),
    event("child", 3500, "tool/result", { message: { toolCallId: "1", isError: true, content: [{ type: "text", text: "Error: no such text\nin /env/a.html" }] } }),
    event("child", 4000, "user/message", { source: { kind: "littlewhale-step-limit", form: "notice" }, content: [{ type: "text", text: "5 steps left." }] }),
    event("lead", 3800, "plugin:littlewhale/stream-timeouts", { kind: "retry", retry: 1, stallRetries: 2, message: "No answer for 60 s." }),
    event("child", 5000, "turn/end", { reason: { kind: "error", error: { message: "It gave up." } } }),
  ];
  const report = tuningReport({ ...seen, events });
  const trouble = report.split("## Trouble")[1].split("##")[0].trim().split("\n");
  assert.deepEqual(trouble, [
    "- +0:03 Mini Builder 1: edit failed: Error: no such text / in a.html",
    "- +0:03 lead, the lead: stalled answer, retry 1 of 2: No answer for 60 s.",
    "- +0:04 Mini Builder 1: was told: 5 steps left.",
    "- +0:05 Mini Builder 1: its turn ended with error: It gave up.",
  ]);
});

test("a page too long for the trace is named by its file and its whole length", () => {
  const given = JSON.stringify({ file_path: "game.html", content: "x".repeat(30_000) });
  const line = traceLine("lead", { type: "tool/call", seq: 1, time: 1, data: { callId: "1", name: "write", arguments: given } });
  assert.match(tuningReport({ ...seen, events: [line] }), new RegExp(`1\\. write \\(file_path: game\\.html, ${given.length} characters in all\\): NO RESULT`));
});

test("with no run, the report holds the checks and says so", () => {
  const report = tuningReport({ ...seen, checks: [{ name: "it opens", ok: false, detail: "no window" }], run: null, events: [], logs: null, folder: null });
  assert.match(report, /1 of 1 checks FAILED\n\n- FAILED: it opens \(no window\)/);
  assert.match(report, /No run was launched\./);
});

test("keys answered a game when the waits with one change more than those without, however much moves by itself", () => {
  const eight = (...values) => [...values, ...values];
  assert.equal(keysAnswered([0, 0, 0], [9, 9, 9]), null, "too few waits to tell");
  assert.equal(keysAnswered(eight(0, 0, 0, 20), eight(40, 40, 40, 50)), true);
  assert.equal(keysAnswered(eight(80, 90, 85, 95), eight(120, 130, 125, 140)), true);
  assert.equal(keysAnswered(eight(0, 20, 0, 20), eight(20, 0, 20, 0)), false);
  assert.equal(keysAnswered([0, 0, 0, 0], [0, 0, 0, 0]), false);
});
