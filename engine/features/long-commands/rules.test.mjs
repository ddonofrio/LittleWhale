import assert from "node:assert/strict";
import { test } from "node:test";
import { argumentsOf, heldText, leftRunningText, longCommandsOn, lookText, reminderText, secondCommandText, sentText, stoppedText, timeText, tooManyText, unknownText, userText, waitingTools, waitOf, waitTexts } from "./rules.mjs";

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
    lookText({ id: "bash-1", elapsedMs: 120_000, printed: false, news: false, first: true, background: false, cappedAtMs: null }),
    '\n\nThe command is still running, after 2 minutes. No output yet.\n- To wait for it: job_output {"job_id": "bash-1", "wait": true}\n- To read what it prints without waiting: job_output {"job_id": "bash-1"}\n- To stop it: job_kill {"job_id": "bash-1"}\n- To let it run while you do other things: job_background {"job_id": "bash-1"}',
  );
});

test("a look says whether the output above is the first, or what came since the last look, or that none came", () => {
  const found = (given) => /minutes\. ([^\n]+)/.exec(lookText({ id: "x", elapsedMs: 240_000, printed: true, news: true, first: false, background: true, cappedAtMs: null, ...given }))[1];
  assert.equal(found({ first: true }), "What it printed so far is above.");
  assert.equal(found({}), "What it printed since you last looked is above.");
  assert.equal(found({ news: false }), "No new output since you last looked.");
  assert.equal(found({ news: false, printed: false }), "No output yet.");
});

test("a look says that the wait was cut to the longest", () => {
  assert.match(lookText({ id: "x", elapsedMs: 3_600_000, printed: false, news: false, first: true, background: false, cappedAtMs: 3_600_000 }), /after 1 hour\. No output yet\.\nYou asked to wait longer: one wait lasts 1 hour at most\.\n- To wait/);
});

const COMMAND = { id: "bash-1", label: "npm run dev", elapsedMs: 300_000 };
const OTHER = { id: "bash-2", label: "make\nall", elapsedMs: 60_000 };
const WAIT = '- To wait for it: job_output {"job_id": "bash-1", "wait": true}';
const STOP = '- To stop it: job_kill {"job_id": "bash-1"}';
const SEND = '- To let it run while you do other things: job_background {"job_id": "bash-1"}';

test("a second command and an answer are held with the same line and calls", () => {
  assert.equal(secondCommandText(COMMAND), `This command did not run: your command \`npm run dev\` is still running, after 5 minutes.\n${WAIT}\n${STOP}\n${SEND}`);
  assert.equal(heldText(COMMAND), `Your answer was not delivered: your command \`npm run dev\` is still running, after 5 minutes.\n${WAIT}\n${STOP}\n${SEND}\nThen give your whole answer again.`);
});

test("the reminder names each command in the background with its calls, and asks for the answer again", () => {
  assert.equal(reminderText([COMMAND]), `Before your answer goes out: a command you sent to the background is still running.\n\`npm run dev\`, after 5 minutes:\n${WAIT}\n${STOP}\nIf it is meant to go on, give your whole answer again: it stays running.`);
  assert.match(reminderText([COMMAND, OTHER]), /^Before your answer goes out: commands you sent to the background are still running\.\n[\s\S]*`make…`, after 1 minute:[\s\S]*If they are meant to go on, give your whole answer again: they stay running\.$/);
});

test("whoever reads the answer is told what goes on, in terms of the tools it has", () => {
  assert.equal(leftRunningText("mini-builder-1", [COMMAND], false), 'mini-builder-1 left a command running, until it ends or is stopped:\n- bash-1, after 5 minutes: `npm run dev`\nTo have it read or stopped, give its id to an agent you launch that runs commands: it reads what it prints with job_output {"job_id": "bash-1"}, and stops it with job_kill {"job_id": "bash-1"}.');
  assert.match(leftRunningText("coder", [COMMAND, OTHER], true), /^coder left commands running, until they end or are stopped:\n[\s\S]*\nRead what it prints with job_output \{"job_id": "bash-1"\}, or the id of another, and stop it with job_kill/);
  assert.equal(userText([COMMAND]), "Still running:\n- `npm run dev`, for 5 minutes\nIt goes on until it ends or you stop the run. Ask to see what it prints or to have it stopped.");
});

test("a stop, a command sent to the background, one too many, and one that is not there are told in a few lines", () => {
  assert.equal(stoppedText(180_000), "\n\nThe command is stopped, after 3 minutes.");
  assert.match(sentText(COMMAND), /^The command is in the background now, after 5 minutes, and runs until it ends or is stopped, also after your answer\. You can run other commands meanwhile\.\n- To wait/);
  assert.equal(tooManyText([COMMAND]), "Not in the background: 1 command of yours runs there, and that is the most at once.\n- bash-1, after 5 minutes: `npm run dev`\nWait for one with job_output, or stop one with job_kill, then try again.");
  assert.equal(unknownText("x", [COMMAND]), "There is no command x. Yours that are still running:\n- bash-1, after 5 minutes: `npm run dev`");
  assert.equal(unknownText("x", []), "There is no command x. None of yours is running.");
});

test("the arguments that set a wait say what they mean here, with the harness's numbers", () => {
  assert.deepEqual(waitTexts(limits).map(({ tool, parameter }) => `${tool}.${parameter}`), ["bash.timeoutMs", "bash.run_in_background", "pwsh.timeoutMs", "pwsh.run_in_background", "job_output.timeout_ms"]);
  assert.equal(waitTexts(limits)[0].text, "Milliseconds to wait before you are told how the command is going. The command is not stopped then: it keeps running, and you decide. Default 120000, at most 3600000.");
});

test("a harness without the feature, or with it off, waits as the tools do", () => {
  assert.equal(longCommandsOn(undefined), false);
  assert.equal(longCommandsOn({ "long-commands": { longCommands: false } }), false);
  assert.deepEqual(waitingTools({}), []);
  assert.deepEqual(waitingTools({ "long-commands": { longCommands: true } }), ["bash", "pwsh", "job_output"]);
});
