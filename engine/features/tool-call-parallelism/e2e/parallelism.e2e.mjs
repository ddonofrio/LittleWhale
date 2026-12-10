// The tool-call-parallelism feature through the public API: how many of a step's reads overlap under each limit,
// a write that never overlaps, results in the order the model wrote the calls, one call per step, and two agents
// with different limits. A timing fixture slows each call down and records when it ran.
import assert from "node:assert/strict";
import { calls, covers, harness, say, test, toolResults } from "../../../testing/index.mjs";
import { mostAtOnce, overlap, timingFixture } from "./timing.mjs";

const FILES = { "a.txt": "alpha", "b.txt": "beta", "c.txt": "gamma" };
const reads = (...paths) => calls(paths.map((path) => ({ name: "read", args: { file_path: path } })));

/** A harness whose lead reads the given files in one step, each call slowed by `ms`, under a limit. */
async function readingHarness(t, { limit, paths = ["a.txt", "b.txt"], ms = 300, spec = {} }) {
  return harness(t, {
    agents: [{ tools: ["read", "write"] }],
    files: FILES,
    features: ["tool-call-parallelism", timingFixture({ defaultMs: ms })],
    options: { "tool-call-parallelism": { maxParallelToolCalls: limit } },
    script: [reads(...paths), say("Read them.")],
    ...spec,
  });
}

const timing = (h) => h.node.command("tool-timing");

test("at a limit of one, two reads of one step run one after the other", async (t) => {
  covers(t, "tool-call-parallelism.maxParallelToolCalls:min", "tool-call-parallelism#safe-calls-overlap", "preset:unsloth");
  const h = await readingHarness(t, { limit: 1, spec: { preset: "unsloth", options: {} } });
  await h.send("Read a and b.");
  const [first, second] = await timing(h);
  assert.equal(overlap(first, second), false);
  assert.equal(toolResults(h.requests()[1]).length, 2);
});

test("at a limit of two, two reads overlap and a third waits for a free place", async (t) => {
  covers(t, "tool-call-parallelism.maxParallelToolCalls:typical", "tool-call-parallelism#safe-calls-overlap");
  const h = await readingHarness(t, { limit: 2, paths: ["a.txt", "b.txt", "c.txt"] });
  await h.send("Read a, b, and c.");
  const records = await timing(h);
  assert.equal(records.length, 3);
  assert.ok(overlap(records[0], records[1]));
  assert.equal(mostAtOnce(records), 2);
});

test("at the largest limit, every read of the step runs at once", async (t) => {
  covers(t, "tool-call-parallelism.maxParallelToolCalls:max", "preset:kilo");
  const h = await readingHarness(t, { limit: 64, paths: ["a.txt", "b.txt", "c.txt"], spec: { preset: "kilo", options: {} } });
  const answer = await h.send("Read a, b, and c.");
  assert.equal(answer.text, "Read them.");
  assert.equal(mostAtOnce(await timing(h)), 3);
});

test("a write between two reads runs alone, whatever the limit", async (t) => {
  covers(t, "tool-call-parallelism#exclusive-runs-alone");
  const h = await readingHarness(t, {
    limit: 64,
    spec: {
      script: [
        calls([
          { name: "read", args: { file_path: "a.txt" } },
          { name: "write", args: { file_path: "w.txt", content: "written" } },
          { name: "read", args: { file_path: "b.txt" } },
        ]),
        say("Done."),
      ],
    },
  });
  await h.send("Read, write, read.");
  const [readA, write, readB] = await timing(h);
  assert.equal(write.name, "write");
  assert.equal(overlap(readA, write), false);
  assert.equal(overlap(write, readB), false);
  assert.equal((await h.files())["w.txt"], "written");
});

test("results reach the model in the order it wrote the calls, though the second finished first", async (t) => {
  covers(t, "tool-call-parallelism#results-in-call-order", "preset:deepseek");
  const h = await harness(t, {
    preset: "deepseek",
    agents: [{ tools: ["read"] }],
    files: FILES,
    features: ["tool-call-parallelism", timingFixture({ delays: { "a.txt": 500, "b.txt": 0 } })],
    script: [reads("a.txt", "b.txt"), say("Read them.")],
  });
  await h.send("Read a and b.");
  const [slow, fast] = await timing(h);
  assert.ok(fast.end < slow.end);
  const results = toolResults(h.requests()[1]);
  assert.deepEqual(results.map((result) => result.id), ["call_1_0", "call_1_1"]);
  assert.match(results[0].text, /alpha/);
  assert.match(results[1].text, /beta/);
});

test("with one call per step, only the first call runs, and the others are paired with a note", async (t) => {
  covers(t, "tool-call-parallelism.oneCallPerStep:on", "tool-call-parallelism#first-call-only");
  const h = await harness(t, {
    features: ["tool-call-parallelism"],
    agents: [{ tools: ["read", "write"] }],
    files: FILES,
    options: { "tool-call-parallelism": { oneCallPerStep: true } },
    script: [
      calls([
        { name: "read", args: { file_path: "a.txt" } },
        { name: "write", args: { file_path: "w.txt", content: "no" } },
        { name: "read", args: { file_path: "b.txt" } },
      ]),
      say("Only one ran."),
    ],
  });
  await h.send("Do three things.");
  const results = toolResults(h.requests()[1]);
  assert.deepEqual(results.map((result) => result.id), ["call_1_0", "call_1_1", "call_1_2"]);
  assert.match(results[0].text, /alpha/);
  assert.equal(
    results[1].text,
    'Error: 1 more tool call(s) in this batch were not executed because at most 1 tool calls run per turn: write {"file_path":"w.txt","content":"no"}. Call them again if you still need their results, and do not describe results you did not receive.',
  );
  assert.match(results[2].text, /^Error: 1 more tool call\(s\) .*: read \{"file_path":"b\.txt"\}\./);
  assert.equal((await h.files())["w.txt"], undefined);
});

test("without one call per step, every call of the step runs", async (t) => {
  covers(t, "tool-call-parallelism.oneCallPerStep:off", "preset:littlewhale");
  const h = await harness(t, {
    features: ["tool-call-parallelism"],
    agents: [{ tools: ["read", "write"] }],
    files: FILES,
    script: [calls([{ name: "read", args: { file_path: "a.txt" } }, { name: "write", args: { file_path: "w.txt", content: "yes" } }]), say("Both ran.")],
  });
  await h.send("Do two things.");
  const results = toolResults(h.requests()[1]);
  assert.match(results[0].text, /alpha/);
  assert.doesNotMatch(results[1].text, /not executed/);
  assert.equal((await h.files())["w.txt"], "yes");
});

/** A harness of two agents started together, each reading a and b in one step. */
function twoAgents(t, agentOptions) {
  const script = [reads("a.txt", "b.txt"), say("Read them.")];
  return harness(t, {
    agents: [{ tools: ["read"] }, { id: "helper", tools: ["read"] }],
    swarm: { agents: [{ agentId: "lead", startOnLaunch: true }, { agentId: "helper", startOnLaunch: true }] },
    files: FILES,
    features: ["agent-definition", "tool-call-parallelism", timingFixture({ defaultMs: 300 })],
    options: { "agent-definition": { startAgents: "all-marked" } },
    agentOptions,
    script: { lead: script, helper: script },
  });
}

/** The timing records of each agent, once the helper has answered too. */
async function recordsByAgent(h) {
  await h.requested(2, "helper");
  const helper = (await h.node.agents()).find((agent) => agent.agentId === "helper");
  const records = await timing(h);
  return { lead: records.filter((record) => record.session === h.node.session), helper: records.filter((record) => record.session === helper.session) };
}

test("two agents of one harness run their reads each under its own limit", async (t) => {
  covers(t, "tool-call-parallelism.maxParallelToolCalls:per-agent");
  const h = await twoAgents(t, { lead: { "tool-call-parallelism": { maxParallelToolCalls: 1 } }, helper: { "tool-call-parallelism": { maxParallelToolCalls: 2 } } });
  await h.send("Read a and b.");
  const { lead, helper } = await recordsByAgent(h);
  assert.equal(overlap(lead[0], lead[1]), false);
  assert.ok(overlap(helper[0], helper[1]));
});

test("two agents of one harness run one call per step each by its own setting", async (t) => {
  covers(t, "tool-call-parallelism.oneCallPerStep:per-agent");
  const h = await twoAgents(t, { helper: { "tool-call-parallelism": { oneCallPerStep: true } } });
  await h.send("Read a and b.");
  await h.requested(2, "helper");
  assert.doesNotMatch(toolResults(h.requests("lead")[1])[1].text, /not executed/);
  assert.match(toolResults(h.requests("helper")[1])[1].text, /were not executed because at most 1 tool calls run per turn/);
});
