// The shell family through the public API, on the scripted model: `bash`'s classes, and `pwsh`, which a POSIX
// node does not offer.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { call, covers, harness, say, test, toolNames, toolResults } from "../../../testing/index.mjs";

/** The parameters of one offered tool, as the model's first request lists them. */
function parametersOf(request, name) {
  const tool = request.body.tools.find((entry) => entry.function.name === name);
  return Object.keys(tool.function.parameters.properties);
}

/**
 * A folder outside the environment that is not a temporary folder, which DeepSeek Harness's sandbox lets commands
 * write to: one next to this file, removed when the test ends.
 */
async function folderOutside(t) {
  const folder = await mkdtemp(fileURLToPath(new URL("./.outside-", import.meta.url)));
  t.after(() => rm(folder, { recursive: true, force: true }));
  return folder;
}

test("bash runs a command in the environment and returns its output", { skip: process.platform === "win32" }, async (t) => {
  covers(t, "tool.bash:valid");
  const h = await harness(t, { agents: [{ tools: ["bash"] }], script: [call("bash", { description: "Print the folder", command: "echo hello; pwd" }), say("Done.")] });
  await h.send("Where are you?");
  const result = h.lastToolResult();
  assert.equal(result.error, false, result.text);
  assert.equal(result.text, `hello\n${await realpath(h.folder)}\n`);
  assert.deepEqual(toolNames(h.requests()[0]), ["bash"]);
});

test("without the job tools bash offers no background runs", { skip: process.platform === "win32" }, async (t) => {
  covers(t, "tool.bash:valid");
  const h = await harness(t, { agents: [{ tools: ["bash"] }], script: [say("Nothing to run.")] });
  await h.send("Hello.");
  assert.ok(!parametersOf(h.requests()[0], "bash").includes("run_in_background"));
});

test("a relative workdir runs the command in that folder of the environment", { skip: process.platform === "win32" }, async (t) => {
  covers(t, "tool.bash:workdir");
  const h = await harness(t, { agents: [{ tools: ["bash"] }], files: { "sub/marker.txt": "here" }, script: [call("bash", { description: "List the folder", command: "pwd; ls", workdir: "sub" }), say("Done.")] });
  await h.send("List sub.");
  assert.equal(h.lastToolResult().text, `${join(await realpath(h.folder), "sub")}\nmarker.txt\n`);
});

test("with the job tools a background command returns a job id at once and its output is read later", { skip: process.platform === "win32" }, async (t) => {
  covers(t, "tool.bash:background");
  const h = await harness(t, {
    agents: [{ tools: ["bash", "job_output"] }],
    script: [
      call("bash", { description: "Wait, then print", command: "sleep 0.3; echo later", run_in_background: true }),
      (request) => call("job_output", { job_id: /background job (\S+)/.exec(toolResults(request).at(-1).text)[1], wait: true }),
      say("Done."),
    ],
  });
  await h.send("Run it in the background.");
  assert.ok(parametersOf(h.requests()[0], "bash").includes("run_in_background"));
  assert.match(toolResults(h.requests()[1]).at(-1).text, /^started background job bash-/);
  const read = toolResults(h.requests()[2]).at(-1).text;
  assert.match(read, /later/);
  assert.match(read, /\[status: completed/);
});

test("arguments that break bash's schema come back as an error naming them", { skip: process.platform === "win32" }, async (t) => {
  covers(t, "tool.bash:invalid-arguments");
  const h = await harness(t, { agents: [{ tools: ["bash"] }], script: [call("bash", { command: 5 }), say("I will fix it.")] });
  await h.send("Run something.");
  const result = h.lastToolResult();
  assert.equal(result.error, true);
  assert.equal(result.text, 'Error: invalid arguments: missing required property "description"; "command" must be a string');
});

test("a command that fails is reported with its error output and exit code, not as a tool error", { skip: process.platform === "win32" }, async (t) => {
  covers(t, "tool.bash:failure");
  const h = await harness(t, { agents: [{ tools: ["bash"] }], script: [call("bash", { description: "Run a missing program", command: "no-such-program-lw" }), say("It is missing.")] });
  await h.send("Run it.");
  const result = h.lastToolResult();
  assert.equal(result.error, false);
  assert.match(result.text, /no-such-program-lw: command not found/);
  assert.match(result.text, /\[exit code: 127\]$/);
});

test("a write outside the environment is denied by the sandbox and writes nothing", { skip: process.platform === "win32" }, async (t) => {
  covers(t, "tool.bash:boundary");
  const outside = await folderOutside(t);
  const h = await harness(t, { agents: [{ tools: ["bash"] }], script: [call("bash", { description: "Write outside", command: `echo no > ${outside}/escaped.txt` }), say("Denied.")] });
  await h.send("Write outside.");
  const { text } = h.lastToolResult();
  assert.match(text, /Operation not permitted/);
  assert.match(text, /\[sandbox: file access denied under workspace-write mode\]/);
  assert.equal(existsSync(join(outside, "escaped.txt")), false);
});

test("asking for wider access needs the user's approval; without a client that approves it is refused", { skip: process.platform === "win32" }, async (t) => {
  covers(t, "tool.bash:boundary");
  const outside = await folderOutside(t);
  const command = `echo no > ${outside}/escaped.txt`;
  const h = await harness(t, {
    agents: [{ tools: ["bash"] }],
    script: [call("bash", { description: "Write outside", command, sandbox_permissions: "danger-full-access", justification: "The file belongs there." }), say("Refused.")],
  });
  await h.send("Write outside.");
  const result = h.lastToolResult();
  assert.equal(result.error, true);
  assert.equal(result.text, 'Error: sandbox escalation to "danger-full-access" requires approval, but no approval channel is available');
  assert.equal(existsSync(join(outside, "escaped.txt")), false);
});

test("asking for wider access reaches a client that approves, and its refusal keeps the command from running", { skip: process.platform === "win32" }, async (t) => {
  covers(t, "tool.bash:boundary");
  const outside = await folderOutside(t);
  const command = `echo no > ${outside}/escaped.txt`;
  const h = await harness(t, {
    agents: [{ tools: ["bash"] }],
    client: { approvals: true },
    answer: () => ({ choice: "reject" }),
    script: [call("bash", { description: "Write outside", command, sandbox_permissions: "danger-full-access", justification: "The file belongs there." }), say("Refused.")],
  });
  await h.send("Write outside.");
  const [interaction] = h.eventsOf("interaction");
  assert.equal(interaction.kind, "approval");
  assert.equal(h.lastToolResult().error, true);
  assert.equal(existsSync(join(outside, "escaped.txt")), false);
});

test("a command past its time-out is killed when the agent cannot follow jobs", { skip: process.platform === "win32" }, async (t) => {
  covers(t, "tool.bash:limits");
  const h = await harness(t, { agents: [{ tools: ["bash"] }], script: [call("bash", { description: "Sleep", command: "sleep 5", timeoutMs: 300 }), say("Too slow.")] });
  await h.send("Sleep.");
  assert.equal(h.lastToolResult().text, "(no output)\n[timed out after 300ms]\n[killed by signal: SIGTERM]");
});

test("output past the shell's cap is cut to its tail and the rest saved to a file the result names", { skip: process.platform === "win32" }, async (t) => {
  covers(t, "tool.bash:limits");
  const h = await harness(t, { agents: [{ tools: ["bash"] }], script: [call("bash", { description: "Print a lot", command: "yes abcdefghij | head -c 200000" }), say("Long.")] });
  await h.send("Print a lot.");
  const { text } = h.lastToolResult();
  assert.ok(text.length < 100_000, `${text.length} characters came back`);
  assert.match(text, /\[output truncated; full output: (\S+)\]$/);
});

test("on POSIX pwsh is not offered, and a note says why", { skip: process.platform === "win32" }, async (t) => {
  covers(t, "tool.pwsh:unavailable");
  const h = await harness(t, { agents: [{ tools: ["pwsh"] }], script: [say("No PowerShell.")] });
  assert.deepEqual(h.node.notes, [`The tool pwsh is not offered to Lead: it needs the win32 platform, and this node runs on ${process.platform}.`]);
  await h.send("Run PowerShell.");
  assert.deepEqual(toolNames(h.requests()[0]), []);
});
