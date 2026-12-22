import assert from "node:assert/strict";
import { test } from "node:test";
import { argumentsOf, endedText, longCommandsOn, lookText, NO_BACKGROUND, stoppedText, timeText, tooManyText, waitingTools, waitOf, waitTexts } from "./rules.mjs";

const limits = { waitMs: 120_000, longestMs: 3_600_000, shortestMs: 10_000 };

test("a call that says nothing waits the harness's time, and one that asks waits what it asks, within the bounds", () => {
  assert.equal(waitOf(undefined, limits), 120_000);
  assert.equal(waitOf(420_000, limits), 420_000);
  assert.equal(waitOf(1, limits), 10_000);
  assert.equal(waitOf(86_400_000, limits), 3_600_000);
  assert.equal(waitOf(undefined, { ...limits, longestMs: 60_000 }), 60_000, "the harness's own wait is bounded too");
  assert.equal(waitOf(-1, limits), -1, "a wrong value is left to the tool, which refuses it");
  assert.equal(waitOf("120", limits), "120");
});

test("a command and a wait get their time, a command sent to the background none", () => {
  const of = (tool, args, sinceLook = null) => argumentsOf({ tool, args, sinceLook, limits });
  assert.deepEqual(of("bash", { command: "ls" }), { command: "ls", timeoutMs: 120_000 });
  assert.deepEqual(of("pwsh", { command: "ls", timeoutMs: 1 }), { command: "ls", timeoutMs: 10_000 });
  assert.equal(of("bash", { command: "ls", run_in_background: true }), null);
  assert.deepEqual(of("job_output", { job_id: "x", wait: true }), { job_id: "x", wait: true, timeout_ms: 120_000 });
  assert.equal(of("read", { file_path: "a" }), null);
});

test("a look without waiting is made at once, unless it follows another before the shortest wait has passed", () => {
  const of = (sinceLook) => argumentsOf({ tool: "job_output", args: { job_id: "x" }, sinceLook, limits });
  assert.equal(of(null), null);
  assert.equal(of(10_000), null);
  assert.deepEqual(of(3_000), { job_id: "x", wait: true, timeout_ms: 7_000 });
});

test("a time is told in seconds, then minutes, then hours and minutes", () => {
  assert.deepEqual([0, 1000, 59_999, 60_000, 150_000, 3_600_000, 3_660_000, 7_500_000].map(timeText), ["0 seconds", "1 second", "59 seconds", "1 minute", "2 minutes", "1 hour", "1 hour 1 minute", "2 hours 5 minutes"]);
});

test("a look says the whole time, that nothing was printed yet, and the calls that wait, read, and stop", () => {
  assert.equal(
    lookText({ id: "bash-1", elapsedMs: 120_000, printed: false, news: false, first: true, cappedAtMs: null }),
    '\n\nThe command is still running, after 2 minutes. No output yet.\n- To wait for it: job_output {"job_id": "bash-1", "wait": true}\n- To read what it prints without waiting: job_output {"job_id": "bash-1"}\n- To stop it: job_kill {"job_id": "bash-1"}',
  );
});

test("a look says whether the output above is the first, or what came since the last look, or that none came", () => {
  const found = (given) => /minutes\. ([^\n]+)/.exec(lookText({ id: "x", elapsedMs: 240_000, printed: true, news: true, first: false, cappedAtMs: null, ...given }))[1];
  assert.equal(found({ first: true }), "What it printed so far is above.");
  assert.equal(found({}), "What it printed since you last looked is above.");
  assert.equal(found({ news: false }), "No new output since you last looked.");
  assert.equal(found({ news: false, printed: false }), "No output yet.");
});

test("a look says that the wait was cut to the longest", () => {
  assert.match(lookText({ id: "x", elapsedMs: 3_600_000, printed: false, news: false, first: true, cappedAtMs: 3_600_000 }), /after 1 hour\. No output yet\.\nYou asked to wait longer: one wait lasts 1 hour at most\.\n- To wait/);
});

test("a stop, the end of an answer's commands, and one command too many are told in a few lines", () => {
  assert.equal(stoppedText(180_000), "\n\nThe command is stopped, after 3 minutes.");
  assert.equal(endedText([{ label: "node a.mjs", elapsedMs: 180_000 }]), "You answered while a command you started was still running, so it was stopped:\n- after 3 minutes: node a.mjs\nIf your work needs it, run it again and wait for the end. Then give your whole answer again.");
  assert.match(endedText([{ label: "a\nb", elapsedMs: 1000 }, { label: "c", elapsedMs: 1000 }]), /^You answered while commands you started were still running, so they were stopped:\n- after 1 second: a…\n- after 1 second: c\nIf your work needs them, /);
  assert.equal(tooManyText([{ id: "bash-1", label: "npm test", elapsedMs: 60_000 }]), "This command did not run: 1 command you started is still running, and that is the most at once.\n- bash-1, after 1 minute: npm test\nWait for one with job_output, or stop one with job_kill, then run this again.");
  assert.match(NO_BACKGROUND, /without that argument/);
});

test("the arguments that set a wait say what they mean here, with the harness's numbers", () => {
  assert.deepEqual(waitTexts(limits).map(({ tool, parameter }) => `${tool}.${parameter}`), ["bash.timeoutMs", "pwsh.timeoutMs", "job_output.timeout_ms"]);
  assert.equal(waitTexts(limits)[0].text, "Milliseconds to wait before you are told how the command is going. The command is not stopped then: it keeps running, and you decide. Default 120000, at most 3600000.");
});

test("a harness without the feature, or with it off, waits as the tools do", () => {
  assert.equal(longCommandsOn(undefined), false);
  assert.equal(longCommandsOn({ "long-commands": { longCommands: false } }), false);
  assert.deepEqual(waitingTools({}), []);
  assert.deepEqual(waitingTools({ "long-commands": { longCommands: true } }), ["bash", "pwsh", "job_output"]);
});
