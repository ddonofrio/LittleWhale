// The jobs family through the public API, on the scripted model: reading, listing, and stopping background
// commands that `bash` started.
import assert from "node:assert/strict";
import { call, covers, harness, say, test, toolNames, toolResults } from "../../../testing/index.mjs";

const POSIX = { skip: process.platform === "win32" };

const JOB_TOOLS = ["bash", "job_output", "job_list", "job_kill"];

/**
 * Open a node whose lead starts `command` in the background, then makes one call per entry of `then`, each built
 * from the job's id, and finally answers "Done.". Resolves with the harness and the text of each tool result.
 */
async function aroundJob(t, command, then, tools = JOB_TOOLS) {
  let id;
  const jobOf = (request) => {
    const text = toolResults(request).at(-1).text;
    id ??= /^started background job (\S+)$/.exec(text)?.[1];
    if (!id) throw new Error(`The first call started no job: ${text}`);
    return id;
  };
  const h = await harness(t, {
    agents: [{ tools }],
    script: [call("bash", { description: "Start in the background", command, run_in_background: true }), ...then.map((step) => (request) => step(jobOf(request))), say("Done.")],
  });
  await h.send("Work with a background job.");
  return { h, texts: toolResults(h.requests().at(-1)).map((result) => result.text) };
}

test("job_output reads what a running background command printed so far", POSIX, async (t) => {
  covers(t, "tool.job_output:valid");
  const { texts } = await aroundJob(t, "echo early; sleep 30", [
    () => call("bash", { description: "Wait a moment", command: "sleep 0.5" }),
    (id) => call("job_output", { job_id: id }),
    (id) => call("job_kill", { job_id: id }),
  ]);
  assert.match(texts[2], /^early\n/);
  assert.match(texts[2], /\[status: running\]$/);
});

test("job_output with wait returns once the job settles, with its output and exit code", POSIX, async (t) => {
  covers(t, "tool.job_output:wait");
  const { texts } = await aroundJob(t, "sleep 0.3; echo finished", [(id) => call("job_output", { job_id: id, wait: true })]);
  assert.match(texts[1], /^finished\n/);
  assert.match(texts[1], /\[status: completed, exit code: 0\]$/);
});

test("a wait past its time-out returns the job still running", POSIX, async (t) => {
  covers(t, "tool.job_output:limits");
  const { texts } = await aroundJob(t, "sleep 30", [(id) => call("job_output", { job_id: id, wait: true, timeout_ms: 200 }), (id) => call("job_kill", { job_id: id })]);
  assert.equal(texts[1], "(no new output)\n[status: running]");
});

test("job_output without a job id comes back as an error naming the parameter", POSIX, async (t) => {
  covers(t, "tool.job_output:invalid-arguments");
  const h = await harness(t, { agents: [{ tools: JOB_TOOLS }], script: [call("job_output", {}), say("I will add it.")] });
  await h.send("Read a job.");
  assert.equal(h.lastToolResult().text, 'Error: invalid arguments: missing required property "job_id"');
  assert.equal(h.lastToolResult().error, true);
});

test("job_output and job_kill of a job that does not exist say so", POSIX, async (t) => {
  covers(t, "tool.job_output:failure", "tool.job_kill:failure");
  const h = await harness(t, { agents: [{ tools: JOB_TOOLS }], script: [call("job_output", { job_id: "bash-0000" }), call("job_kill", { job_id: "bash-0000" }), say("No such job.")] });
  await h.send("Read a job.");
  const texts = toolResults(h.requests().at(-1)).map((result) => result.text);
  assert.deepEqual(texts, ["Error: unknown job bash-0000", "Error: unknown job bash-0000"]);
});

test("job_list lists the agent's jobs with their kind, status, and command", POSIX, async (t) => {
  covers(t, "tool.job_list:valid");
  const { texts } = await aroundJob(t, "sleep 30", [() => call("job_list", {}), (id) => call("job_kill", { job_id: id })]);
  assert.match(texts[1], /^bash-[0-9a-f]+ \[bash\] running — sleep 30$/);
});

test("job_kill stops a running job, which then reads as killed", POSIX, async (t) => {
  covers(t, "tool.job_kill:valid");
  const { texts } = await aroundJob(t, "sleep 30", [(id) => call("job_kill", { job_id: id }), (id) => call("job_output", { job_id: id, wait: true, timeout_ms: 5000 })]);
  assert.match(texts[1], /^requested cancellation of job bash-[0-9a-f]+$/);
  assert.match(texts[2], /\[status: killed/);
});

test("an agent given only some job tools is offered only those", POSIX, async (t) => {
  covers(t, "tool.job_list:valid");
  const h = await harness(t, { agents: [{ tools: ["bash", "job_list"] }], script: [say("Nothing.")] });
  await h.send("Hello.");
  assert.deepEqual(toolNames(h.requests()[0]).sort(), ["bash", "job_list"]);
});
