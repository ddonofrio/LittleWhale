// The run's own programs with real processes of this machine and no sandbox: what ps shows, what kill stops, and that a
// process the run did not start is neither shown nor stopped.
import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { existsSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createOwnPrograms } from "./own-programs.mjs";

const MAC = { skip: process.platform === "darwin" ? false : "the programs stand in on macOS only" };

const run = (program, ...args) => new Promise((resolve) => execFile(program, args, { encoding: "utf8" }, (error, stdout, stderr) => resolve({ status: error?.code ?? 0, stdout, stderr })));

/** A process that waits, ended with the test. */
function waiting(t, seconds) {
  const child = spawn("/bin/sleep", [String(seconds)], { stdio: "ignore" });
  t.after(() => child.kill("SIGKILL"));
  return child;
}

function setUp(t) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "lw-o-")));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const [mine, other] = [waiting(t, 301), waiting(t, 302)];
  const rows = [mine, other].map(({ pid }) => ({ pid, ppid: process.pid, pgid: pid, startedAt: 0 }));
  const programs = createOwnPrograms({ environment: join(base, "env"), base, family: async () => ({ processes: rows, members: new Set([mine.pid]) }) });
  t.after(() => programs.close());
  return { base, mine, other, programs };
}

test("ps and pgrep show the run's process and not another, which ps names as not the run's", MAC, async (t) => {
  const { mine, other, programs } = setUp(t);
  const listed = await run(join(programs.bin, "ps"), "aux");
  assert.match(listed.stdout, /sleep 301/);
  assert.doesNotMatch(listed.stdout, /sleep 302/);
  const asked = await run(join(programs.bin, "ps"), "-p", String(other.pid));
  assert.equal(asked.stderr, `ps: ${other.pid} is not a process of this run; only those are shown here.\n`);
  assert.equal((await run(join(programs.bin, "pgrep"), "-f", "sleep 30")).stdout, `${mine.pid}\n`);
});

test("pkill stops the run's process and leaves another running", MAC, async (t) => {
  const { mine, other, programs } = setUp(t);
  const ended = new Promise((resolve) => mine.once("exit", (_code, signal) => resolve(signal)));
  assert.equal((await run(join(programs.bin, "pkill"), "-f", "sleep 30")).status, 0);
  assert.equal(await ended, "SIGTERM");
  assert.equal(other.exitCode, null);
  assert.equal(other.signalCode, null);
});

test("the folder goes when it is closed, and none is made where the run's commands could write it", MAC, (t) => {
  const { base, programs } = setUp(t);
  programs.close();
  assert.equal(existsSync(programs.folder), false);
  assert.equal(createOwnPrograms({ environment: base, base, family: async () => ({ processes: [], members: new Set() }) }), null);
});
