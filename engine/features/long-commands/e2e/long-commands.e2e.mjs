// The long-commands feature through the public API, on the scripted model and the real shell. A second lasts 20 ms
// here (`secondMs`), so the start wait of 120 seconds is 2.4 seconds, the shortest of 10 is 200 ms, and the times the
// agent reads are those of the scaled clock.
import assert from "node:assert/strict";
import { execFile, spawnSync } from "node:child_process";
import { call, calls, covers, hang, harness, say, systemText, test, toolNames, toolResults } from "../../../testing/index.mjs";
import { withClock } from "../../date-time/e2e/clock.mjs";
import { isPlanner, onClock, plan, routesOf } from "../../smart-planner/e2e/scripts.mjs";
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
/** The text of a request's last message. */
const lastText = (request) => [request.body.messages.at(-1).content].flat().map((part) => part.text ?? part).join("");
const wait = (more = {}) => (request) => call("job_output", { job_id: idIn(request), wait: true, ...more });
const read = () => (request) => call("job_output", { job_id: idIn(request) });
const background = () => (request) => call("job_background", { job_id: idIn(request) });
const stop = () => (request) => call("job_kill", { job_id: idIn(request) });

/** A node whose lead has only a shell, with this feature on. */
const open = (t, script, { options = {}, features = [], agents = [{ tools: ["bash"] }], ...spec } = {}) =>
  harness(t, { features: [...features, FAST], agents, script, ...spec, options: { ...spec.more, "long-commands": { longCommands: true, ...options } } });

/** Whether a process whose command line holds `mark` runs on this machine. */
const runs = (mark) => new Promise((resolve) => execFile("pgrep", ["-f", mark], (error) => resolve(!error)));

/** The same at once, for a step of the scripted model. */
const runsNow = (mark) => spawnSync("pgrep", ["-f", mark]).status === 0;

/** A number no other process has in its command line, to find one by. */
const markOf = () => `9${String(Math.random()).slice(2, 9)}`;

test("a command that runs past its wait gives the turn back with what it printed, and a second wait returns the rest and the exit code", POSIX, async (t) => {
  covers(t, "long-commands#gives-back", "long-commands#nothing-lost", "long-commands.longCommands:on", "long-commands.commandWaitSeconds:typical", "long-commands.longestCommandWaitSeconds:typical");
  const h = await open(t, [bash("echo one; sleep 3.5; echo two; sleep 0.3; echo three; exit 3"), wait(), say("It failed.")]);
  const answer = await h.send("Run it.");
  assert.equal(answer.text, "It failed.");
  const [first, second] = texts(h.requests()[2]);
  assert.match(first, /^one\n\[still running after 2400ms; moved to background job (bash-[0-9a-f]+)\]\n\nThe command is still running, after 2 minutes\. What it printed so far is above\.\n- To wait for it: job_output \{"job_id": "\1", "wait": true\}\n- To read what it prints without waiting: job_output \{"job_id": "\1"\}\n- To stop it: job_kill \{"job_id": "\1"\}\n- To let it run while you do other things: job_background \{"job_id": "\1"\}$/);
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
    assert.deepEqual(toolNames(h.requests()[0]), longCommands ? ["bash", "job_background", "job_kill", "job_output"] : ["bash"]);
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

test("while a command runs unattended a second one is refused, other tools work, and in the background it lets others run", POSIX, async (t) => {
  covers(t, "long-commands#second-refused", "long-commands#sent-to-background", "tool.job_background:valid", "tool.job_background:invalid-arguments", "tool.job_background:failure");
  const h = await open(
    t,
    [
      bash("echo first; sleep 1.2; echo built; sleep 60", { timeoutMs: 10_000 }),
      bash("echo second > second.txt"),
      call("read", { file_path: "notes.txt" }),
      call("job_background", {}),
      call("job_background", { job_id: "bash-0" }),
      background(),
      bash("echo third; sleep 1.2"),
      read(),
      stop(),
      say("Built."),
    ],
    { agents: [{ tools: ["bash", "read"] }], files: { "notes.txt": "a note" } },
  );
  const answer = await h.send("Build it.");
  assert.equal(answer.text, "Built.");
  const [, second, note, invalid, unknown, sent, third, later] = texts(h.requests()[9]);
  assert.match(second, /^Error: This command did not run: your command `echo first; [^`]+` is still running, after 1\d seconds\.\n- To wait for it: job_output \{"job_id": "(bash-[0-9a-f]+)", "wait": true\}\n- To stop it: job_kill \{"job_id": "\1"\}\n- To let it run while you do other things: job_background \{"job_id": "\1"\}$/);
  assert.match(note, /a note/, "a tool that runs no command works meanwhile");
  assert.match(invalid, /missing required property "job_id"/);
  assert.match(unknown, /^Error: There is no command bash-0\. Yours that are still running:\n- bash-/);
  assert.match(sent, /^The command is in the background now, after \d+ seconds, and runs until it ends or is stopped, also after your answer\. You can run other commands meanwhile\.\n- To wait for it: /);
  assert.equal(third, "third\n");
  assert.match(later, /^built\n\[status: running\]\n\nThe command is still running, after [^\n]+ What it printed since you last looked is above\.\n- To wait[^\n]+\n- To read[^\n]+\n- To stop[^\n]+$/, "one in the background is not offered to be sent there");
  assert.equal((await h.files())["second.txt"], undefined, "the refused command ran nothing");
  assert.equal(h.requests().length, 10, "nothing is held once it is stopped");
});

test("an answer given while a command runs unattended is held with the same line, and nothing is stopped", POSIX, async (t) => {
  covers(t, "long-commands#answer-held");
  const mark = markOf();
  const alive = [];
    const h = await open(t, [bash(`sleep ${mark}`, { timeoutMs: 10_000 }), say("All done."), (request) => (alive.push(runsNow(`sleep ${mark}`)), stop()(request)), say("All done, without that command.")]);
  const answer = await h.send("Run it.");
  assert.equal(answer.text, "All done, without that command.");
  assert.deepEqual(alive, [true], "it runs on while the answer is held");
  assert.match(lastText(h.requests()[2]), new RegExp(`^Your answer was not delivered: your command \`sleep ${mark}\` is still running, after \\d+ seconds\\.\\n- To wait [^]+\\n- To stop [^]+\\n- To let it run [^]+\\nThen give your whole answer again\\.$`));
  assert.equal(h.requests().length, 4);
});

test("an agent that only answers is let through after three held in a row, and its command goes on in the background", POSIX, async (t) => {
  covers(t, "long-commands#answers-again-and-again", "long-commands#user-told", "long-commands#ends-with-the-run");
  const mark = markOf();
  const h = await open(t, [bash(`sleep ${mark}`, { timeoutMs: 10_000 }), ...["One.", "Two.", "Three.", "Four."].map((text) => say(text)), say("Hello again.")]);
  const answer = await h.send("Run it.");
  assert.match(answer.text, new RegExp(`^Four\\.\\n\\nStill running:\\n- \`sleep ${mark}\`, for \\d+ (?:seconds|minutes?)\\nIt goes on until it ends or you stop the run\\. Ask to see what it prints or to have it stopped\\.$`));
  assert.equal(await runs(`sleep ${mark}`), true);
  await h.node.close();
  assert.equal(await runs(`sleep ${mark}`), false, "the node's close ends it");
});

/** A lead that launches a runner, with a shell, and then another. */
const TEAM = {
  features: ["agent-definition", "subagents", "agent-messaging", "background-jobs", "turn-lifecycle"],
  agents: [{ tools: ["subagent"] }, { id: "coder", tools: ["bash"] }],
  swarm: { subagents: { enabled: true, agentIds: ["coder"], parallel: 1, serial: 4, stopOthers: false } },
};
const launch = (prompt) => call("subagent", { description: "one step", prompt, agent: "coder" });

test("a command in the background outlives its agent: one reminder, the lead is told, and a later agent reads and stops it", POSIX, async (t) => {
  covers(t, "long-commands#reminded-once", "long-commands#outlives-its-agent", "long-commands#user-told");
  const mark = markOf();
  const alive = [];
  const h = await open(
    t,
    {
      lead: [launch("Start it."), (request) => (alive.push(runsNow(`sleep ${mark}`)), launch(`Read it and stop it: ${/bash-[0-9a-f]+/.exec(texts(request).at(-1))[0]}`)), say("All done.")],
      coder: [
        bash(`echo ready; sleep ${mark}`, { run_in_background: true }),
        read(),
        say("Started."),
        say("It is started, and meant to go on."),
        (request) => call("job_output", { job_id: /bash-[0-9a-f]+/.exec(JSON.stringify(request.body.messages))[0] }),
        stop(),
        say("Stopped."),
      ],
    },
    TEAM,
  );
  const answer = await h.send("Serve it.");
  assert.equal(answer.text, "All done.", "nothing runs any more, so the user is told of nothing");
  const coder = h.requests("coder");
  assert.match(texts(coder[1])[0], /^started background job (bash-[0-9a-f]+)\n\nThe command runs in the background until it ends or is stopped, also after your answer\. You can run other commands meanwhile\.\n- To wait for it: job_output \{"job_id": "\1", "wait": true\}/);
  assert.match(lastText(coder[3]), new RegExp(`^Before your answer goes out: a command you sent to the background is still running\\.\\n\`echo ready; sleep ${mark}\`, after \\d+ [^]+\\nIf it is meant to go on, give your whole answer again: it stays running\\.$`));
  assert.deepEqual(alive, [true], "its agent has ended, and it has not");
  const [first] = texts(h.requests("lead")[1]);
  assert.match(first, /It is started, and meant to go on\.[^]*\n\ncoder-1 left a command running, until it ends or is stopped:\n- (bash-[0-9a-f]+), after \d+ [^\n]+: `echo ready; sleep \d+`\nTo have it read or stopped, give its id to an agent you launch that runs commands: it reads what it prints with job_output \{"job_id": "\1"\}, and stops it with job_kill \{"job_id": "\1"\}\.$/);
  const [found, stopped] = texts(coder.at(-1));
  assert.match(found, /^ready\n\[status: running\]/, "a later agent reads it from the start, though the first one had read it");
  assert.match(stopped, /The command is stopped, after/);
  assert.equal(await runs(`sleep ${mark}`), false);
  assert.equal(coder.length, 7, "one reminder for its agent, and none for the one that only looked");
});

test("the user is told once under the lead's answer what a subagent left running, and the user's stop ends it", POSIX, async (t) => {
  covers(t, "long-commands#user-told", "long-commands#ends-with-the-run");
  const mark = markOf();
  const h = await open(
    t,
    { lead: [launch("Start it."), say("It serves."), say("Hello."), hang()], coder: [bash(`sleep ${mark}`, { run_in_background: true }), say("Started."), say("Started, and it goes on.")] },
    TEAM,
  );
  const answer = await h.send("Serve it.");
  assert.match(answer.text, new RegExp(`^It serves\\.\\n\\nStill running:\\n- \`sleep ${mark}\`, for `));
  assert.equal((await h.send("Hi.")).text, "Hello.");
  const last = h.send("Go on.");
  await h.requested(4, "lead");
  assert.equal(await runs(`sleep ${mark}`), true);
  await h.node.stop("lead");
  await last;
  for (let tries = 0; tries < 100 && (await runs(`sleep ${mark}`)); tries++) await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(await runs(`sleep ${mark}`), false);
});

test("an answer is held again only for a command its agent was not reminded of", POSIX, async (t) => {
  covers(t, "long-commands#reminded-once");
  const h = await open(t, [bash("sleep 60", { run_in_background: true }), say("One."), bash("sleep 61", { run_in_background: true }), say("Two."), say("Three."), say("Four.")]);
  const answer = await h.send("Run them.");
  assert.match(answer.text, /^Three\.\n\nStill running:\n- `sleep 60`[^]+- `sleep 61`/);
  assert.match(lastText(h.requests()[4]), /^Before your answer goes out: commands you sent to the background are still running\./);
  assert.match((await h.send("And now?")).text, /^Four\.$/, "a later answer is neither held nor told again");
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
  const h = await open(t, [bash("sleep 60", { timeoutMs: 10_000 }), stop(), say("Done.")], { agents: [{ tools: ["bash"] }, { id: "scout", tools: ["read"] }] });
  await h.send("Run it.");
  const [first, ...later] = h.requests().map((request) => request.body.tools);
  assert.deepEqual(toolNames(h.requests()[0]), ["bash", "job_background", "job_kill", "job_output"]);
  for (const tools of later) assert.deepEqual(tools, first, "the tools never change, so the prompt cache is kept");
  const { properties } = first.find((tool) => tool.function.name === "bash").function.parameters;
  assert.match(properties.run_in_background.description, /^Start it in the background: /);
  assert.match(properties.timeoutMs.description, /Default 120000, at most 3600000\.$/);
  assert.doesNotMatch(systemText(h.requests()[0]), /Track every background job/);
});

test("with as many commands in the background as the harness allows, one more is refused with their list", POSIX, async (t) => {
  covers(t, "long-commands#background-limit");
  const slow = (more) => ({ name: "bash", args: { description: "Run it", command: "sleep 60", ...more } });
  const attended = (tool) => (request) => call(tool, { job_id: /"job_id": "(bash-[0-9a-f]+)"/.exec(texts(request)[2])[1] });
  const h = await open(t, [calls([slow({ run_in_background: true }), slow({ run_in_background: true }), slow({ timeoutMs: 10_000 })]), attended("job_background"), stop(), attended("job_background"), bash("echo more"), say("Done."), say("Done.")], { features: ["background-jobs"], more: { "background-jobs": { maxJobsPerAgent: 1 } } });
  await h.send("Run them.");
  const results = texts(h.requests()[5]);
  assert.match(results[1], /^Error: Not in the background: 1 command of yours runs there, and that is the most at once\.\n- bash-[0-9a-f]+, after \d+ seconds?: `sleep 60`/);
  assert.match(results[2], /still running, after 1\d seconds/, "one the agent attends may run beside it");
  assert.match(results[3], /^Error: Not in the background: 1 command/);
  assert.match(results[5], /^The command is in the background now/, "with a place free it is sent");
  assert.equal(results[6], "more\n");
});

test("each look is a step: the planner reviews the agent between two, and the chronometer tells the time in one", POSIX, async (t) => {
  covers(t, "long-commands#each-look-a-step");
  const clock = await onClock(t);
  /** A step that depends on its request, answered at a time. */
  const at = (time, step) => (request) => clock.at(time, step(request));
  const agent = [bash("sleep 60", { timeoutMs: 10_000 }), at("10:10", wait({ timeout_ms: 10_000 })), at("10:30", wait({ timeout_ms: 10_000 })), stop(), call("task_done", { outcome: "It hangs." }), say("It hangs.")];
  const h = await open(t, [], {
    features: [clock.mount, withClock(chronometer, clock.path)],
    more: { "smart-planner": { smartPlanner: true, plannerStartsAfterMinutes: 0 }, "task-chronometer": { taskChronometer: true, chronometerMinutes: 5 } },
    routes: routesOf({ agent: { lead: agent }, planner: { lead: [plan(["Run it"])] } }),
  });
  const answer = await h.send("Run it.");
  assert.equal(answer.text, "It hangs.", JSON.stringify(answer));
  const turns = h.requests().map((request) => (isPlanner(request) ? "planner" : "agent")).join(" ");
  assert.match(turns, /^agent planner agent planner agent planner agent/, "its planner looks between two looks when its minutes are due");
  assert.match(texts(h.requests().findLast((request) => !isPlanner(request))).join("\n"), /The command is still running[\s\S]*You have been working on your current task for \d+ minutes/);
});
