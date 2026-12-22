// The long-commands feature through the public API, on the scripted model and the real shell. A second lasts 20 ms
// here (`secondMs`), so the start wait of 120 seconds is 2.4 seconds, the shortest of 10 is 200 ms, and the times the
// agent reads are those of the scaled clock.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { call, calls, covers, harness, say, systemText, test, toolNames, toolResults } from "../../../testing/index.mjs";
import { testClock, withClock } from "../../date-time/e2e/clock.mjs";
import { goOn, isPlanner, plan, routesOf } from "../../smart-planner/e2e/scripts.mjs";
import chronometer from "../../task-chronometer/feature.mjs";
import feature from "../feature.mjs";

const POSIX = { skip: process.platform === "win32" };
const SECOND_MS = 20;

/** The feature on a fast clock. */
const FAST = withClock(feature, undefined, { secondMs: SECOND_MS });

const bash = (command, more = {}) => call("bash", { description: "Run it", command, ...more });
const texts = (request) => toolResults(request).map((result) => result.text);
/** The job the first look of a request's results names. */
const idIn = (request) => /"job_id": "(bash-[0-9a-f]+)"/.exec(texts(request).join("\n"))?.[1];
const wait = (more = {}) => (request) => call("job_output", { job_id: idIn(request), wait: true, ...more });
const read = () => (request) => call("job_output", { job_id: idIn(request) });
const stop = () => (request) => call("job_kill", { job_id: idIn(request) });

/** A node whose lead has only a shell, with this feature on. */
const open = (t, script, { options = {}, features = [], agents = [{ tools: ["bash"] }], ...spec } = {}) =>
  harness(t, { features: [...features, FAST], agents, script, ...spec, options: { ...spec.more, "long-commands": { longCommands: true, ...options } } });

/** Whether a process whose command line holds `mark` runs on this machine. */
const runs = (mark) => new Promise((resolve) => execFile("pgrep", ["-f", mark], (error) => resolve(!error)));

/** A number no other process has in its command line, to find one by. */
const markOf = () => `9${String(Math.random()).slice(2, 9)}`;

test("a command that runs past its wait gives the turn back with what it printed, and a second wait returns the rest and the exit code", POSIX, async (t) => {
  covers(t, "long-commands#gives-back", "long-commands#nothing-lost", "long-commands.longCommands:on", "long-commands.commandWaitSeconds:typical", "long-commands.longestCommandWaitSeconds:typical");
  const h = await open(t, [bash("echo one; sleep 3.5; echo two; sleep 0.3; echo three; exit 3"), wait(), say("It failed.")]);
  const answer = await h.send("Run it.");
  assert.equal(answer.text, "It failed.");
  const [first, second] = texts(h.requests()[2]);
  assert.match(first, /^one\n\[still running after 2400ms; moved to background job (bash-[0-9a-f]+)\]\n\nThe command is still running, after 2 minutes\. What it printed so far is above\.\n- To wait for it: job_output \{"job_id": "\1", "wait": true\}\n- To read what it prints without waiting: job_output \{"job_id": "\1"\}\n- To stop it: job_kill \{"job_id": "\1"\}$/);
  assert.equal(second, "two\nthree\n[status: completed, exit code: 3]");
  assert.equal(h.requests().length, 3, "the end of a command that was waited for is told once");
});

test("a command that ends within its wait returns what it returns without the feature", POSIX, async (t) => {
  covers(t, "long-commands#quick-unchanged", "long-commands.longCommands:off");
  const script = () => [bash("echo out; echo err >&2; exit 2"), bash("true"), say("Done.")];
  const results = [];
  for (const longCommands of [true, false]) {
    const h = await open(t, script(), { options: { longCommands } });
    await h.send("Run them.");
    results.push(texts(h.requests()[2]));
    assert.deepEqual(toolNames(h.requests()[0]), longCommands ? ["bash", "job_kill", "job_output"] : ["bash"]);
  }
  assert.deepEqual(results[0], ["out\n[stderr]\nerr\n[exit code: 2]", "(no output)"]);
  assert.deepEqual(results[0], results[1]);
});

test("a hung command piped through tail costs one wait for each look, each says the whole time and that nothing came, and a stop ends it", POSIX, async (t) => {
  covers(t, "long-commands#hung-command");
  const mark = markOf();
  const h = await open(t, [bash(`(echo working; sleep ${mark}) 2>&1 | tail -n 30`, { timeoutMs: 120_000 }), wait(), wait(), wait(), stop(), say("It hangs.")], { features: ["tool-result-notes"], more: { "tool-result-notes": { identicalResultLimit: 3 } } });
  const started = Date.now();
  await h.send("Take the pictures.");
  assert.ok(Date.now() - started < 30_000);
  const [first, second, third, fourth, stopped] = texts(h.requests()[5]);
  assert.match(first, /The command is still running, after 2 minutes\. No output yet\.\n/);
  assert.match(second, /^\(no new output\)\n\[status: running\]\n\nThe command is still running, after 4 minutes\. No output yet\.\n/);
  assert.match(third, /after [67] minutes\. No output yet\./);
  assert.match(fourth, /after (?:8|9|10) minutes\. No output yet\./);
  assert.doesNotMatch([second, third, fourth].join("\n"), /it will not change/, "a command that runs is not a result that repeats");
  assert.match(stopped, /^requested cancellation of job bash-[0-9a-f]+\n\nThe command is stopped, after \d+ minutes\.$/);
  assert.equal(await runs(`sleep ${mark}`), false, "nothing of it is left");
  assert.equal(h.requests().length, 6, "the stop is told once");
});

test("what a command prints between looks is told once, and a look with nothing new says so", POSIX, async (t) => {
  covers(t, "long-commands#nothing-lost", "long-commands#looks-apart");
  const h = await open(t, [bash("for i in 1 2 3; do echo line $i; sleep 0.9; done; sleep 60", { timeoutMs: 60_000 }), wait({ timeout_ms: 90_000 }), read(), read(), stop(), say("Enough.")]);
  await h.send("Run it.");
  const results = texts(h.requests()[5]);
  const lines = results.join("\n").match(/^line \d$/gm);
  assert.deepEqual(lines, ["line 1", "line 2", "line 3"]);
  assert.match(results[1], /What it printed since you last looked is above\./);
  assert.match(results[3], /No new output since you last looked\./);
  const looks = h.sessionEvents().filter((event) => event.type === "tool/result").map((event) => event.time);
  assert.ok(looks[2] - looks[1] >= 180 && looks[3] - looks[2] >= 180, "looks without waiting are kept the shortest time apart");
});

test("the call sets its own wait, no shorter than the shortest and no longer than the longest, and is told of the second", POSIX, async (t) => {
  covers(t, "long-commands#asked-wait", "long-commands.commandWaitSeconds:min", "long-commands.longestCommandWaitSeconds:min");
  const h = await open(t, [bash("sleep 60", { timeoutMs: 1 }), wait({ timeout_ms: 90_000_000 }), stop(), say("Done.")], { options: { commandWaitSeconds: 10, longestCommandWaitSeconds: 10 } });
  await h.send("Run it.");
  const [first, second] = texts(h.requests()[3]);
  assert.match(first, /after 1\d seconds\. No output yet\.\n- To wait/);
  assert.match(second, /No output yet\.\nYou asked to wait longer: one wait lasts 10 seconds at most\.\n- To wait/);
});

test("the largest waits are accepted, and a command ends its call as soon as it ends", POSIX, async (t) => {
  covers(t, "long-commands.commandWaitSeconds:max", "long-commands.longestCommandWaitSeconds:max");
  const h = await open(t, [bash("sleep 0.2; echo done"), say("Done.")], { options: { commandWaitSeconds: 3600, longestCommandWaitSeconds: 86_400 } });
  await h.send("Run it.");
  assert.deepEqual(texts(h.requests()[1]), ["done\n"]);
});

test("neither a command nor a wait for one is stopped by the tool call time limit", POSIX, async (t) => {
  covers(t, "long-commands#no-time-limit");
  const h = await open(t, [bash("sleep 5; echo end"), wait(), say("Done.")], { features: ["tool-call-timeout"], more: { "tool-call-timeout": { toolTimeout: 1 } } });
  await h.send("Run it.");
  const [first, second] = texts(h.requests()[2]);
  assert.match(first, /still running, after 2 minutes/);
  assert.match(second, /after 4 minutes|^end\n/);
});

test("a command still running when its agent answers is stopped, and the agent is told and answers again", POSIX, async (t) => {
  covers(t, "long-commands#stopped-at-answer");
  const mark = markOf();
  const h = await open(t, [bash(`sleep ${mark}`, { timeoutMs: 10_000 }), say("All done."), say("All done, without that command.")]);
  const answer = await h.send("Run it.");
  assert.equal(answer.text, "All done, without that command.");
  assert.equal(await runs(`sleep ${mark}`), false);
  assert.match(JSON.stringify(h.requests()[2].body.messages.at(-1)), new RegExp(`You answered while a command you started was still running, so it was stopped:\\\\n- after \\d+ seconds: sleep ${mark}\\\\nIf your work needs it, run it again and wait for the end\\. Then give your whole answer again\\.`));
  assert.equal(h.requests().length, 3);
});

test("a subagent's background command is stopped and told at its answer, and the lead's own goes on", POSIX, async (t) => {
  covers(t, "long-commands#subagent-background");
  const tools = ["bash", "job_output", "job_kill"];
  const h = await open(
    t,
    {
      lead: [bash("sleep 1.5; echo built", { run_in_background: true }), call("subagent", { description: "build", prompt: "Build.", agent: "coder" }), say("Started."), say("The build is done.")],
      coder: [bash("sleep 60", { run_in_background: true }), say("Started."), say("I stopped it.")],
    },
    { features: ["agent-definition", "subagents", "agent-messaging", "background-jobs"], more: { "background-jobs": { jobCompletionWakes: true } }, agents: [{ tools: [...tools, "subagent"] }, { id: "coder", tools }], swarm: { subagents: { enabled: true, agentIds: ["coder"], parallel: 1, serial: 4, stopOthers: false } } },
  );
  await h.send("Build it.");
  assert.match(JSON.stringify(h.requests("coder")[2].body.messages.at(-1)), /You answered while a command you started was still running/);
  assert.match(texts(h.requests("lead")[2]).at(-1), /I stopped it\./);
  await h.requested(4, "lead");
  assert.match(JSON.stringify(h.requests("lead")[3].body.messages.at(-1)), /built/);
});

test("a server started with & outlives its command", POSIX, async (t) => {
  covers(t, "long-commands#server-lives");
  const mark = markOf();
  const h = await open(t, [bash(`sleep ${mark} > /dev/null 2>&1 & sleep 0.2; echo up`), bash("echo next"), say("It serves.")]);
  await h.send("Serve it.");
  assert.deepEqual(texts(h.requests()[2]), ["up\n", "next\n"]);
  assert.equal(h.requests().length, 3, "nothing is held or stopped at the answer");
  // On Linux a server ends with the command that started it, with or without this feature.
  if (process.platform === "darwin") assert.equal(await runs(`sleep ${mark}`), true);
  await h.node.close();
  assert.equal(await runs(`sleep ${mark}`), false, "and ends with the node");
});

test("an agent with a shell alone has the tools to follow a command from its first request, and they stay the same", POSIX, async (t) => {
  covers(t, "long-commands#tools-from-the-start");
  const h = await open(t, [bash("sleep 60", { run_in_background: true }), bash("sleep 60", { timeoutMs: 10_000 }), stop(), say("Done.")], { features: ["permission-modes"], agents: [{ tools: ["bash"] }, { id: "scout", tools: ["read"] }] });
  await h.send("Run it.");
  const [first, ...later] = h.requests().map((request) => request.body.tools);
  assert.deepEqual(toolNames(h.requests()[0]), ["bash", "job_kill", "job_output"]);
  for (const tools of later) assert.deepEqual(tools, first, "the tools never change, so the prompt cache is kept");
  const { properties } = first.find((tool) => tool.function.name === "bash").function.parameters;
  assert.ok(!("run_in_background" in properties));
  assert.doesNotMatch(systemText(h.requests()[0]), /background job/, "nor is it told about background jobs");
  assert.match(properties.timeoutMs.description, /Default 120000, at most 3600000\.$/);
  assert.match(texts(h.requests()[1])[0], /^Error: This command did not run: there is no run_in_background here\./);
});

test("with as many commands left running as the harness allows, one more is refused with their list", POSIX, async (t) => {
  covers(t, "long-commands#left-running-limit");
  const slow = { name: "bash", args: { description: "Run it", command: "sleep 60", timeoutMs: 10_000 } };
  const h = await open(t, [calls([slow, slow]), bash("echo more"), stop(), bash("echo more"), say("Done."), say("Done.")], { features: ["background-jobs"], more: { "background-jobs": { maxJobsPerAgent: 2 } } });
  await h.send("Run them.");
  const results = texts(h.requests()[4]);
  assert.match(results[2], /^Error: This command did not run: 2 commands you started are still running, and that is the most at once\.\n- bash-[0-9a-f]+, after \d+ seconds: sleep 60\n- bash-/);
  assert.equal(results[4], "more\n");
});

test("each look is a step: the planner reviews the agent between two, and the chronometer tells the time in one", POSIX, async (t) => {
  covers(t, "long-commands#each-look-a-step");
  const clock = await testClock(t, "2040-01-01T00:00:00Z"); // the task starts by the real clock, long before
  const agent = [bash("sleep 60", { timeoutMs: 10_000 }), wait({ timeout_ms: 10_000 }), wait({ timeout_ms: 10_000 }), stop(), call("task_done", { outcome: "It hangs." }), say("It hangs.")];
  const h = await open(t, [], {
    features: ["smart-planner", withClock(chronometer, clock.path)],
    more: { "smart-planner": { smartPlanner: true, firstReviewStep: 1, reviewAfterCalls: 1 }, "task-chronometer": { taskChronometer: true, chronometerMinutes: 5 } },
    routes: routesOf({ agent: { lead: agent }, planner: { lead: [plan(["Run it"], { calls: 1 }), goOn(1), goOn(1), goOn(1), goOn(1)] } }),
  });
  const answer = await h.send("Run it.");
  assert.equal(answer.text, "It hangs.", JSON.stringify(answer));
  const turns = h.requests().map((request) => (isPlanner(request) ? "planner" : "agent")).join(" ");
  assert.match(turns, /^agent planner agent planner agent planner agent/, "its planner looks after every look");
  assert.match(texts(h.requests().findLast((request) => !isPlanner(request))).join("\n"), /The command is still running[\s\S]*You have been working on your current task for \d+ minutes/);
});
