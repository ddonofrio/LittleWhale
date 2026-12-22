import assert from "node:assert/strict";
import { test } from "node:test";
import { problemsOfFeature } from "../../definition/options.mjs";
import { families } from "../../tools/index.mjs";
import { jobsRow } from "../../tools/jobs/family.mjs";
import feature, { PLUGIN } from "./feature.mjs";
import { longCommandsTransform } from "./transforms.mjs";

const ON = { longCommands: true, commandWaitSeconds: 120, longestCommandWaitSeconds: 3600 };
const agents = [{ id: "builder", tools: ["bash"] }, { id: "runner", tools: ["bash", "job_output", "job_list"] }, { id: "scout", tools: ["read"] }];
const compiled = (options = ON, platform = "darwin") => feature.compile({ definition: { agents, options: { "long-commands": options, "background-jobs": { maxJobsPerAgent: 4, jobCompletionWakes: true } } }, options, platform, paths: { environment: "/env" } });

test("the long-commands feature is a sound declaration, off in every preset, with two minutes and one hour to start with", () => {
  assert.deepEqual(problemsOfFeature(feature), []);
  const start = (id) => [...new Set(Object.values(feature.options.find((option) => option.id === id).presets))];
  assert.deepEqual(["longCommands", "commandWaitSeconds", "longestCommandWaitSeconds"].map(start), [[false], [120], [3600]]);
});

test("off, or with no agent that has a shell on this platform, it changes nothing", () => {
  assert.deepEqual(compiled({ ...ON, longCommands: false }), {});
  assert.deepEqual(compiled(ON, "win32"), {});
});

test("on, an agent with a shell is given the job tools it lacks, on the row its family would mount", () => {
  const out = compiled();
  const row = jobsRow({ "long-commands": ON, "background-jobs": { jobCompletionWakes: true } });
  assert.deepEqual(out.tools(agents[0]), { job_output: { from: "job_output" }, job_kill: { from: "job_kill" } });
  assert.deepEqual(out.tools(agents[1]), { job_kill: { from: "job_kill" } });
  assert.deepEqual(out.preset(agents[0]), [row]);
  assert.deepEqual([out.tools(agents[2]), out.preset(agents[2])], [{}, []]);
  assert.deepEqual(out.root, [{ id: "littlewhale-long-commands", name: PLUGIN, config: { waitMs: 120_000, longestMs: 3_600_000, atOnce: 4, agents: { "lw-builder": { background: false }, "lw-runner": { background: true } } } }]);
});

test("the job tools it gives declare what their family declares", () => {
  const declared = feature.declareTools({ agent: agents[0], definition: { options: { "long-commands": ON } }, families });
  assert.deepEqual(Object.keys(declared), ["job_output", "job_kill"]);
  assert.equal(declared.job_output.readOnly, true);
  assert.deepEqual(feature.declareTools({ agent: agents[2], definition: { options: { "long-commands": ON } }, families }), {});
  assert.deepEqual(feature.declareTools({ agent: agents[0], definition: { options: {} }, families }), {});
});

test("a request says what the wait means, and leaves out run_in_background for an agent that has no job tools of its own", () => {
  const transform = longCommandsTransform({ waitMs: 120_000, longestMs: 3_600_000 });
  const body = { tools: [{ type: "function", function: { name: "bash", parameters: { type: "object", properties: { timeoutMs: { type: "number", description: "Timeout" }, run_in_background: { type: "boolean" } } } } }] };
  const parameters = (field) => transform.request(body, { fields: { longCommands: field } }).tools[0].function.parameters.properties;
  assert.match(parameters("wait").timeoutMs.description, /^Milliseconds to wait before you are told/);
  assert.deepEqual([Object.keys(parameters("wait")), Object.keys(parameters("background"))], [["timeoutMs"], ["timeoutMs", "run_in_background"]]);
  assert.equal(transform.applies({ fields: {} }), false);
});
