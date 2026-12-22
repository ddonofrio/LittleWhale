import assert from "node:assert/strict";
import { test } from "node:test";
import { problemsOfFamily } from "../../definition/options.mjs";
import shell, { shellConfig } from "./family.mjs";
import jobs, { hasJobTools, JOBS_ROW, NO_LONG_COMMANDS } from "../jobs/family.mjs";

test("the shell and jobs families are sound declarations", () => {
  assert.deepEqual(problemsOfFamily(shell), []);
  assert.deepEqual(problemsOfFamily(jobs), []);
});

test("bash runs on POSIX and pwsh on Windows", () => {
  assert.deepEqual(shell.tools.find((tool) => tool.id === "bash").needs, { platform: "posix" });
  assert.deepEqual(shell.tools.find((tool) => tool.id === "pwsh").needs, { platform: "win32" });
});

test("background runs, and promotion of a command that times out, are on only for an agent with job tools", () => {
  assert.equal(hasJobTools({ tools: ["bash", "job_output"] }), true);
  assert.equal(hasJobTools({ tools: ["bash"] }), false);
  assert.deepEqual(shellConfig({ tools: ["bash", "job_list"] }), { enableRunInBackground: true, promoteOnTimeout: true });
  assert.deepEqual(shellConfig({ tools: ["bash"] }), { enableRunInBackground: false, promoteOnTimeout: false });
  assert.deepEqual(shellConfig({ tools: ["bash"] }, { "long-commands": { longCommands: true } }), { enableRunInBackground: true, promoteOnTimeout: true }, "or whom the long-commands feature gives them");
});

test("an agent's shell mounts tool-bash with its configuration, under its library id", () => {
  const out = shell.compile({ agent: { tools: ["bash"] }, tools: ["bash"] });
  assert.deepEqual(out.preset, [{ id: "tool-bash", name: "@deepseek-ai/dsh-tool-bash", config: { enableRunInBackground: false, promoteOnTimeout: false } }]);
  assert.deepEqual(out.surface, { bash: { from: "bash" } });
});

test("the job tools mount tool-jobs once, with the tools asked for on the surface", () => {
  const out = jobs.compile({ tools: ["job_output", "job_kill"] });
  assert.deepEqual(out.preset, [JOBS_ROW]);
  assert.deepEqual(out.surface, { job_output: { from: "job_output" }, job_kill: { from: "job_kill" } });
});

test("job_background is the long-commands feature's to give: the family mounts nothing for it, and says when it is not given", () => {
  const agent = { name: "Coder", tools: ["bash", "job_background"] };
  const compiled = (options) => jobs.compile({ agent, tools: ["job_background"], options });
  assert.deepEqual(compiled({}), { preset: [], surface: {}, notes: [`The tool job_background is not offered to Coder: ${NO_LONG_COMMANDS}.`] });
  assert.deepEqual(compiled({ "long-commands": { longCommands: true } }).notes, []);
});
