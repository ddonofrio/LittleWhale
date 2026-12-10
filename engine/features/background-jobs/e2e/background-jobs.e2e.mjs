// The background-jobs feature through the public API, on the scripted model: a background command returns its job
// at once; a settled job wakes its idle agent or stays quiet; the job limit refuses one more; a subagent's job ends
// with it; stopping an agent kills its jobs with turn-lifecycle's cancelStopsJobs; and terminals are withheld from an
// agent without them.
import assert from "node:assert/strict";
import { call, covers, hang, harness, say, test, toolNames, toolResults } from "../../../testing/index.mjs";

const POSIX = { skip: process.platform === "win32" };

const JOB_TOOLS = ["bash", "job_output", "job_list", "job_kill"];

/** A short pause, for something that must not happen. */
const quiet = (ms = 1500) => new Promise((resolve) => setTimeout(resolve, ms));

/** The id a background bash call's result names. */
const jobOf = (request) => /started background job (\S+)/.exec(toolResults(request).at(-1).text)?.[1];

/** A node whose lead has the shell and the job tools, with this feature's options. */
function jobs(t, options, script, extra = {}) {
  return harness(t, { features: ["background-jobs"], agents: [{ tools: JOB_TOOLS }], options: { "background-jobs": options }, script, ...extra });
}

test("a command run in the background returns its job at once, and job_output reads what it printed", POSIX, async (t) => {
  covers(t, "background-jobs#start-returns-id", "background-jobs.maxJobsPerAgent:typical");
  const h = await jobs(t, { maxJobsPerAgent: 4 }, [
    call("bash", { description: "Print", command: "echo hello", run_in_background: true }),
    (request) => call("job_output", { job_id: jobOf(request), wait: true }),
    say("Read it."),
  ]);
  await h.send("Run it in the background.");
  const [started, output] = toolResults(h.requests()[2]).map((result) => result.text);
  assert.match(started, /^started background job bash-[0-9a-f]+$/);
  assert.match(output, /^hello\n/);
});

test("with jobCompletionWakes on, an idle agent whose job settles gets one message, and a turn runs", POSIX, async (t) => {
  covers(t, "background-jobs#completion-wakes", "background-jobs.jobCompletionWakes:on", "background-jobs.maxJobsPerAgent:max");
  const h = await jobs(t, { jobCompletionWakes: true, maxJobsPerAgent: 100 }, [call("bash", { description: "Build", command: "sleep 0.3; echo built", run_in_background: true }), say("Started."), say("The build is done.")]);
  await h.send("Build in the background.");
  await h.requested(3);
  assert.match(JSON.stringify(h.requests()[2].body.messages.at(-1)), /background job bash-\S+/);
});

test("with jobCompletionWakes off, a job that settles starts no turn", POSIX, async (t) => {
  covers(t, "background-jobs#completion-quiet", "background-jobs.jobCompletionWakes:off", "background-jobs.maxJobsPerAgent:unlimited");
  const h = await jobs(t, { jobCompletionWakes: false, maxJobsPerAgent: null }, [call("bash", { description: "Build", command: "sleep 0.2; echo built", run_in_background: true }), say("Started.")]);
  await h.send("Build in the background.");
  await h.seen("session", (event) => event.event.type === "job/settled");
  await quiet();
  assert.equal(h.requests().length, 2);
});

test("with maxJobsPerAgent jobs running, one more is refused with DeepSeek Harness's sentence", POSIX, async (t) => {
  covers(t, "background-jobs#limit-refused", "background-jobs.maxJobsPerAgent:min");
  const h = await jobs(t, { maxJobsPerAgent: 1 }, [
    call("bash", { description: "One", command: "sleep 30", run_in_background: true }),
    call("bash", { description: "Two", command: "sleep 30", run_in_background: true }),
    (request) => call("job_kill", { job_id: /bash-[0-9a-f]+/.exec(toolResults(request).at(-2).text)[0] }),
    say("Stopped."),
  ]);
  await h.send("Start two jobs.");
  const refused = toolResults(h.requests()[2]).at(-1).text;
  assert.match(refused, /background job limit reached for this owner \(limit: 1\); use job_kill to stop an unneeded job/);
});

test("a subagent's background job is killed when the subagent ends", POSIX, async (t) => {
  covers(t, "background-jobs#child-jobs-end");
  const h = await harness(t, {
    features: ["background-jobs", "agent-definition", "subagents", "agent-messaging"],
    agents: [{ tools: ["subagent"] }, { id: "coder", tools: JOB_TOOLS }],
    swarm: { subagents: { enabled: true, agentIds: ["coder"], parallel: 1, serial: 4, stopOthers: false } },
    options: { "background-jobs": { jobCompletionWakes: false } },
    script: {
      lead: [call("subagent", { description: "build", prompt: "Start the build.", agent: "coder" }), say("The coder is done.")],
      coder: [call("bash", { description: "Build", command: "sleep 1; echo late > late.txt", run_in_background: true }), say("Started.")],
    },
  });
  await h.send("Have the coder start the build.");
  await quiet(2500);
  assert.equal((await h.files())["late.txt"], undefined);
});

test("with cancelStopsJobs, stopping the agent kills its running jobs", POSIX, async (t) => {
  covers(t, "background-jobs#stop-kills-jobs");
  const h = await harness(t, {
    features: ["background-jobs", "turn-lifecycle"],
    agents: [{ tools: JOB_TOOLS }],
    options: { "background-jobs": { jobCompletionWakes: false }, "turn-lifecycle": { cancelStopsJobs: true } },
    script: [call("bash", { description: "Build", command: "sleep 30", run_in_background: true }), hang()],
  });
  const answered = h.send("Build.");
  await h.requested(2);
  await h.node.stop("lead");
  await answered;
  const settled = await h.seen("session", (event) => event.event.type === "job/settled");
  assert.match(JSON.stringify(settled.event.data), /killed/);
});

test("without terminals an agent's terminal tools are withheld with a note; an agent with them is offered them", POSIX, async (t) => {
  covers(t, "background-jobs#terminals-withheld", "background-jobs.terminals:on", "background-jobs.terminals:off", "background-jobs.terminals:per-agent");
  const h = await harness(t, {
    features: ["background-jobs"],
    agents: [{ tools: ["terminal_open"] }, { id: "helper", tools: ["terminal_open"] }],
    options: { "background-jobs": { terminals: false } },
    agentOptions: { lead: { "background-jobs": { terminals: true } } },
    script: [say("Hi.")],
  });
  assert.deepEqual(h.node.notes, ["The tool terminal_open is not offered to Helper: the harness does not give it persistent terminals (terminals is off)."]);
  await h.send("Hi.");
  assert.deepEqual(toolNames(h.requests()[0]), ["terminal_open"]);
});
