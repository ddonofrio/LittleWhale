// The terminals family through the public API, on the scripted model: a persistent shell session opened, written
// to, read, signalled, listed, and closed.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { call, covers, harness, say, test, toolNames, toolResults } from "../../../testing/index.mjs";

const POSIX = { skip: process.platform === "win32" };

const TERMINAL_TOOLS = ["terminal_open", "terminal_send", "terminal_read", "terminal_signal", "terminal_close", "terminal_list"];

/**
 * Open a node whose lead opens a terminal with `open`'s arguments, then makes one call per entry of `then`, each
 * built from the terminal's id and the request it answers, and answers "Done.". Resolves with the harness and the
 * text of each tool result.
 */
async function inTerminal(t, then, { open = { type: "shell" }, tools = TERMINAL_TOOLS, files } = {}) {
  let id;
  const idOf = (request) => {
    const text = toolResults(request).at(-1).text;
    id ??= /^started terminal session (pty-\d+)/.exec(text)?.[1];
    if (!id) throw new Error(`The first call opened no terminal: ${text}`);
    return id;
  };
  const h = await harness(t, { agents: [{ tools }], files, script: [call("terminal_open", open), ...then.map((step) => (request) => step(idOf(request), request)), say("Done.")] });
  await h.send("Work in a terminal.");
  return { h, texts: toolResults(h.requests().at(-1)).map((result) => result.text) };
}

/** A folder outside the environment that is not a temporary folder: one next to this file, removed when the test ends. */
async function folderOutside(t) {
  const folder = await mkdtemp(fileURLToPath(new URL("./.outside-", import.meta.url)));
  t.after(() => rm(folder, { recursive: true, force: true }));
  return folder;
}

test("terminal_open starts a shell session and returns its id and prompt", POSIX, async (t) => {
  covers(t, "tool.terminal_open:valid");
  const { h, texts } = await inTerminal(t, [], { open: { type: "shell", name: "main" } });
  assert.equal(texts[0], "started terminal session pty-1 (main) [type: shell]\ndsh> ");
  assert.deepEqual(toolNames(h.requests()[0]).sort(), [...TERMINAL_TOOLS].sort());
});

test("terminal_open with a relative cwd starts the shell in that folder of the environment", POSIX, async (t) => {
  covers(t, "tool.terminal_open:cwd");
  const { h, texts } = await inTerminal(t, [(id) => call("terminal_send", { sessionId: id, text: "pwd" })], { open: { type: "shell", cwd: "sub" }, files: { "sub/a.txt": "a" } });
  assert.match(texts[1], new RegExp(`^pwd\\n${join(await realpath(h.folder), "sub")}\\n`));
});

test("terminal_open without a type comes back as an error naming it", POSIX, async (t) => {
  covers(t, "tool.terminal_open:invalid-arguments");
  const h = await harness(t, { agents: [{ tools: TERMINAL_TOOLS }], script: [call("terminal_open", {}), say("I will name one.")] });
  await h.send("Open a terminal.");
  assert.equal(h.lastToolResult().error, true);
  assert.match(h.lastToolResult().text, /^Error: invalid arguments: .*type/);
});

test("terminal_open of a type no backend provides says so", POSIX, async (t) => {
  covers(t, "tool.terminal_open:failure");
  const h = await harness(t, { agents: [{ tools: TERMINAL_TOOLS }], script: [call("terminal_open", { type: "python" }), say("Only shells.")] });
  await h.send("Open a Python terminal.");
  assert.equal(h.lastToolResult().text, 'Error: no PTY backend registered for "python"');
});

test("a terminal opened outside the environment still cannot write there", POSIX, async (t) => {
  covers(t, "tool.terminal_open:boundary");
  const outside = await folderOutside(t);
  const { texts } = await inTerminal(t, [(id) => call("terminal_send", { sessionId: id, text: "echo no > escaped.txt" })], { open: { type: "shell", cwd: outside } });
  assert.match(texts[1], /escaped\.txt: Operation not permitted/);
  assert.equal(existsSync(join(outside, "escaped.txt")), false);
});

test("terminal_send keeps the shell's state from one send to the next", POSIX, async (t) => {
  covers(t, "tool.terminal_send:valid");
  const { texts } = await inTerminal(t, [(id) => call("terminal_send", { sessionId: id, text: "export WHALE=blue" }), (id) => call("terminal_send", { sessionId: id, text: "echo $WHALE" })]);
  assert.equal(texts[2], "echo $WHALE\nblue\ndsh> \n[wait: stdin_read]\n[session: running]");
});

test("with the job tools a send runs in the background and its output is read as a job", POSIX, async (t) => {
  covers(t, "tool.terminal_send:background");
  const { texts } = await inTerminal(t, [
    (id) => call("terminal_send", { sessionId: id, text: "sleep 0.3; echo surfaced", run_in_background: true }),
    (id, request) => call("job_output", { job_id: /^started background job (\S+)$/.exec(toolResults(request).at(-1).text)[1], wait: true }),
  ], { tools: [...TERMINAL_TOOLS, "job_output"] });
  assert.match(texts[1], /^started background job pty-send-/);
  assert.match(texts[2], /surfaced/);
});

test("without the job tools terminal_send offers no background sends", POSIX, async (t) => {
  covers(t, "tool.terminal_send:valid");
  const h = await harness(t, { agents: [{ tools: ["terminal_send"] }], script: [say("Nothing.")] });
  await h.send("Hello.");
  const send = h.requests()[0].body.tools.find((tool) => tool.function.name === "terminal_send");
  assert.deepEqual(Object.keys(send.function.parameters.properties), ["sessionId", "text", "submit"]);
});

test("a send to a session that does not exist says so", POSIX, async (t) => {
  covers(t, "tool.terminal_send:failure", "tool.terminal_read:failure");
  const h = await harness(t, { agents: [{ tools: TERMINAL_TOOLS }], script: [call("terminal_send", { sessionId: "pty-9", text: "ls" }), call("terminal_read", { sessionId: "pty-9" }), say("No session.")] });
  await h.send("Use a terminal.");
  const results = toolResults(h.requests().at(-1));
  assert.deepEqual(results.map((result) => result.text), ["Error: unknown PTY session pty-9", "Error: unknown PTY session pty-9"]);
});

test("a write outside the environment from a terminal is denied by the sandbox", POSIX, async (t) => {
  covers(t, "tool.terminal_send:boundary");
  const outside = await folderOutside(t);
  const { texts } = await inTerminal(t, [(id) => call("terminal_send", { sessionId: id, text: `echo no > ${outside}/escaped.txt` })]);
  assert.match(texts[1], /escaped\.txt: Operation not permitted/);
  assert.equal(existsSync(join(outside, "escaped.txt")), false);
});

test("a send whose command stays silent returns once the shell looks idle, without proving the command ended", POSIX, async (t) => {
  covers(t, "tool.terminal_send:limits");
  const { texts } = await inTerminal(t, [(id) => call("terminal_send", { sessionId: id, text: "sleep 30" }), (id) => call("terminal_signal", { sessionId: id, signal: "SIGINT" })]);
  assert.equal(texts[1], "sleep 30\n\n[wait: inferred_idle]\n[session: running]");
});

test("output past the terminal's result cap is cut with a marker", POSIX, async (t) => {
  covers(t, "tool.terminal_send:limits");
  const { texts } = await inTerminal(t, [(id) => call("terminal_send", { sessionId: id, text: "yes abcdefghi | head -c 400000" })]);
  assert.ok(Buffer.byteLength(texts[1]) <= 262_144, `${Buffer.byteLength(texts[1])} bytes came back`);
  assert.match(texts[1], /\[output truncated\]$/);
});

test("terminal_read returns a page of the session's retained output", POSIX, async (t) => {
  covers(t, "tool.terminal_read:valid");
  const { texts } = await inTerminal(t, [(id) => call("terminal_send", { sessionId: id, text: "printf 'one\\ntwo\\nthree\\n'" }), (id) => call("terminal_read", { sessionId: id, offset: 1, count: 3 })]);
  assert.equal(texts[2], "one\ntwo\nthree\n[lines: 1-4 of 5]");
});

test("terminal_signal interrupts the command running in the foreground", POSIX, async (t) => {
  covers(t, "tool.terminal_signal:valid");
  const { texts } = await inTerminal(t, [
    (id) => call("terminal_send", { sessionId: id, text: "sleep 30" }),
    (id) => call("terminal_signal", { sessionId: id, signal: "SIGINT" }),
    (id) => call("terminal_send", { sessionId: id, text: "echo back" }),
  ]);
  assert.match(texts[2], /^delivered SIGINT to foreground process group \d+$/);
  assert.match(texts[3], /^echo back\nback\n/);
});

test("a signal the tool does not allow comes back as an error listing the allowed ones", POSIX, async (t) => {
  covers(t, "tool.terminal_signal:invalid-arguments");
  const { texts } = await inTerminal(t, [(id) => call("terminal_signal", { sessionId: id, signal: "SIGUSR1" })]);
  assert.equal(texts[1], 'Error: invalid arguments: "signal" must be one of ["SIGINT","SIGTERM","SIGKILL","SIGTSTP","SIGHUP"]');
});

test("terminal_close ends the session, and closing it again says it is unknown", POSIX, async (t) => {
  covers(t, "tool.terminal_close:valid", "tool.terminal_close:failure");
  const { texts } = await inTerminal(t, [(id) => call("terminal_close", { sessionId: id }), (id) => call("terminal_close", { sessionId: id }), () => call("terminal_list", {})]);
  assert.equal(texts[1], "closed terminal session pty-1");
  assert.equal(texts[2], "Error: unknown PTY session pty-1");
  assert.doesNotMatch(texts[3], /pty-1/);
});

test("terminal_list lists the agent's open sessions", POSIX, async (t) => {
  covers(t, "tool.terminal_list:valid");
  const { texts } = await inTerminal(t, [() => call("terminal_list", {})], { open: { type: "shell", name: "main" } });
  assert.match(texts[1], /^pty-1 \(main\) \[shell\] running pid=\d+$/);
});
