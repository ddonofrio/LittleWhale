import assert from "node:assert/strict";
import { test } from "node:test";
import { problemsOfFeature } from "../../definition/options.mjs";
import { families } from "../../tools/index.mjs";
import { jobsRow } from "../../tools/jobs/family.mjs";
import feature, { PLUGIN, TOOL_PLUGIN } from "./feature.mjs";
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
  const own = { id: "littlewhale-job-background", name: TOOL_PLUGIN };
  assert.deepEqual(Object.keys(out.tools(agents[0])), ["job_output", "job_kill", "job_background"]);
  assert.deepEqual(Object.keys(out.tools(agents[1])), ["job_kill", "job_background"]);
  assert.deepEqual(out.preset(agents[0]), [row, own]);
  assert.deepEqual([out.tools(agents[2]), out.preset(agents[2])], [{}, []]);
  assert.deepEqual(out.root, [{ id: "littlewhale-long-commands", name: PLUGIN, config: { waitMs: 120_000, longestMs: 3_600_000, atOnce: 4, stopEnds: true, underAnswer: true, agents: ["lw-builder", "lw-runner"] } }]);
});

test("the job tools it gives declare what their family declares", () => {
  const declared = feature.declareTools({ agent: agents[0], definition: { options: { "long-commands": ON } }, families });
  assert.deepEqual(Object.keys(declared), ["job_output", "job_kill", "job_background"]);
  assert.equal(declared.job_output.readOnly, true);
  assert.deepEqual(feature.declareTools({ agent: agents[2], definition: { options: { "long-commands": ON } }, families }), {});
  assert.deepEqual(feature.declareTools({ agent: agents[0], definition: { options: {} }, families }), {});
});

test("a request of an agent with a shell says what the arguments of a command mean, and no other request changes", () => {
  const transform = longCommandsTransform({ waitMs: 120_000, longestMs: 3_600_000 });
  const body = { tools: [{ type: "function", function: { name: "bash", parameters: { type: "object", properties: { timeoutMs: { type: "number", description: "Timeout" }, run_in_background: { type: "boolean", description: "Run" } } } } }] };
  const { properties } = transform.request(body, {}).tools[0].function.parameters;
  assert.match(properties.timeoutMs.description, /^Milliseconds to wait before you are told/);
  assert.match(properties.run_in_background.description, /^Start it in the background: /);
  assert.deepEqual([{}, { longCommands: true }].map((fields) => transform.applies({ fields })), [false, true]);
});
