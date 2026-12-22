import assert from "node:assert/strict";
import { test } from "node:test";
import { problemsOfFeature } from "../../definition/options.mjs";
import jobsFamily, { jobsRow } from "../../tools/jobs/family.mjs";
import feature, { registryLimit, UNLIMITED_JOBS } from "./feature.mjs";

const agents = [{ id: "lead", name: "Lead", tools: ["terminal_open", "bash"] }, { id: "helper", name: "Helper", tools: ["bash"] }];

test("the background-jobs feature is a sound declaration", () => {
  assert.deepEqual(problemsOfFeature(feature), []);
});

test("compile sets the job registry's limit, no limit as its largest value", () => {
  const out = feature.compile({ definition: { agents, options: {} }, options: { maxJobsPerAgent: 4 }, optionsFor: () => ({ terminals: true }) });
  assert.deepEqual(out.patch, [{ id: "jobs", config: { maxConcurrentJobsPerOwner: 4 } }]);
  assert.deepEqual(out.root, []);
  assert.equal(feature.compile({ definition: { agents, options: {} }, options: { maxJobsPerAgent: null }, optionsFor: () => ({ terminals: true }) }).patch[0].config.maxConcurrentJobsPerOwner, UNLIMITED_JOBS);
});

test("an agent given terminal tools without terminals gets a note, and the plugin that withholds them is mounted", () => {
  const out = feature.compile({ definition: { agents, options: {} }, options: {}, optionsFor: () => ({ terminals: false }) });
  assert.deepEqual(out.notes, ["The tool terminal_open is not offered to Lead: the harness does not give it persistent terminals (terminals is off)."]);
  assert.equal(out.root[0].id, "littlewhale-background-jobs");
});

test("the jobs family wakes or stays quiet by jobCompletionWakes, and keeps DeepSeek Harness's default without it", () => {
  const row = (options) => jobsFamily.compile({ tools: ["job_list"], options }).preset[0];
  assert.deepEqual(row({ "background-jobs": { jobCompletionWakes: false } }).config, { completionDelivery: "quiet" });
  assert.deepEqual(row({ "background-jobs": { jobCompletionWakes: true } }).config, { completionDelivery: "wakeup" });
  assert.equal(row({}).config, undefined);
});

test("while commands give the turn back, the registry keeps places for the calls of one step beside the jobs left running", () => {
  const long = { "long-commands": { longCommands: true } };
  const parallel = (count) => ({ "tool-call-parallelism": { maxParallelToolCalls: count } });
  assert.equal(registryLimit({ maxJobsPerAgent: 4 }, { options: { ...long, ...parallel(3) } }), 7);
  assert.equal(registryLimit({ maxJobsPerAgent: 4 }, { options: { ...long, ...parallel(3) }, agentOptions: { coder: parallel(5) } }), 9);
  assert.equal(registryLimit({ maxJobsPerAgent: 4 }, { options: long }), 14);
  assert.equal(registryLimit({ maxJobsPerAgent: null }, { options: long }), UNLIMITED_JOBS);
  assert.equal(registryLimit({ maxJobsPerAgent: 4 }, { options: {} }), 4);
});

test("the job tools wait as long as the long-commands feature lets a call ask, and never less than they did", () => {
  const longest = (seconds) => jobsRow({ "long-commands": { longCommands: true, longestCommandWaitSeconds: seconds } }).config.maxWaitTimeoutMs;
  assert.equal(longest(3600), 3_600_000);
  assert.equal(longest(60), 600_000);
});
