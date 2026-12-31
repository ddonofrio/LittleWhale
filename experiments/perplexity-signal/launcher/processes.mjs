// The programs the launcher starts. Each has a process group of its own, so that Ctrl+C reaches the launcher alone,
// which then stops them in order, and so that whatever a program leaves behind can be stopped with it.

import { spawn } from "node:child_process";
import { once } from "node:events";
import { closeSync, openSync } from "node:fs";

const alive = new Set();
/** Signals a whole group. A group that is gone is no error. */
function signalGroup(pid, signal) {
  try {
    process.kill(-pid, signal);
  } catch (failure) {
    if (failure.code !== "ESRCH" && failure.code !== "EPERM") throw failure;
  }
}
// The last resort, for a launcher that ends without having stopped its programs.
process.on("exit", () => {
  for (const { pid } of alive) signalGroup(pid, "SIGKILL");
});

/**
 * Starts a program that writes everything it says into `log`.
 * @param {string} command @param {string[]} args @param {{cwd?: string, env?: object, log: string}} options
 */
export async function startProgram(command, args, { cwd, env, log }) {
  const out = openSync(log, "a");
  const child = spawn(command, args, { cwd, env: { ...process.env, ...env }, detached: true, stdio: ["ignore", out, out] });
  closeSync(out);
  const exited = once(child, "exit").catch(() => {});
  await once(child, "spawn");
  alive.add(child);
  exited.then(() => signalGroup(child.pid, "SIGKILL")).finally(() => alive.delete(child));
  return {
    pid: child.pid,
    get running() {
      return child.exitCode === null && child.signalCode === null;
    },
    /** Whether the program ended by itself with something other than success. */
    get failed() {
      return !this.running && child.exitCode !== 0;
    },
    /** Asks the program to end, and ends its whole group when it has not after `grace` milliseconds. */
    async stop(grace = 20_000) {
      if (!this.running) return;
      child.kill("SIGTERM");
      const timer = setTimeout(() => signalGroup(child.pid, "SIGKILL"), grace);
      await exited;
      clearTimeout(timer);
    },
  };
}

/** Runs a command line in a shell to its end. Resolves with its exit code and what it said; ends it after `ms`. */
export async function runShell(line, { cwd, ms = 60_000 } = {}) {
  const child = spawn("/bin/sh", ["-c", line], { cwd, detached: true, stdio: ["ignore", "pipe", "pipe"] });
  let output = "";
  for (const stream of [child.stdout, child.stderr]) stream.setEncoding("utf8").on("data", (text) => (output += text));
  alive.add(child);
  const timer = setTimeout(() => signalGroup(child.pid, "SIGKILL"), ms);
  // `exit` and not `close`: a service the command leaves running keeps its output open.
  const [code] = await once(child, "exit");
  clearTimeout(timer);
  alive.delete(child);
  return { code, output: output.trim() };
}
