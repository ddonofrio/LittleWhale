import assert from "node:assert/strict";
import { test } from "node:test";
import { problemsOfFamily } from "../../definition/options.mjs";
import terminals, { GROUP_ID, TERMINAL_TOOLS, terminalRows } from "./family.mjs";

test("the terminals family is a sound declaration of the six terminal tools", () => {
  assert.deepEqual(problemsOfFamily(terminals), []);
  assert.deepEqual(terminals.tools.map((tool) => tool.id), TERMINAL_TOOLS);
});

test("the terminals run in an isolated group of their own, with the shell of the platform", () => {
  const [group] = terminalRows({ agent: { tools: ["terminal_open"] }, platform: "darwin" });
  assert.equal(group.id, GROUP_ID);
  assert.deepEqual(group.isolate, { terminals: true });
  assert.deepEqual(group.config.find((row) => row.id === "lw-terminal-shell").config, { shellDialect: "bash" });
  assert.deepEqual(terminalRows({ agent: { tools: [] }, platform: "win32" })[0].config.find((row) => row.id === "lw-terminal-shell").config, { shellDialect: "pwsh" });
});

test("terminal_send runs in the background only for an agent with job tools", () => {
  const tool = (agent) => terminalRows({ agent, platform: "linux" })[0].config.find((row) => row.id === "lw-tool-terminal").config;
  assert.deepEqual(tool({ tools: ["terminal_send", "job_output"] }), { enableRunInBackground: true });
  assert.deepEqual(tool({ tools: ["terminal_send"] }), { enableRunInBackground: false });
});

test("only the tools asked for go on the surface", () => {
  const out = terminals.compile({ agent: { tools: ["terminal_open", "terminal_read"] }, tools: ["terminal_open", "terminal_read"], platform: "linux" });
  assert.deepEqual(out.surface, { terminal_open: { from: "terminal_open" }, terminal_read: { from: "terminal_read" } });
});
