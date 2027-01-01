// Running the programs of a check: what a model wrote, and the compilers that build it. Each program gets its
// arguments as a list, no input, a time limit, and a process group of its own that is ended with it.

import { spawn } from "node:child_process";
import { copyFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";

/** What is kept of each output. A program that writes more is ended. */
const MOST_OUTPUT = 4_000_000;
/** The variables a program is given, where they are set: what finds the language tools, and nothing else. */
const KEPT = ["PATH", "HOME", "JAVA_HOME", "RUSTUP_HOME", "CARGO_HOME", "DEVELOPER_DIR", "SDKROOT"];

/**
 * Runs a program to its end or to `limit` milliseconds, in the folder `cwd`.
 * @returns {Promise<{status: number|null, signal: string|null, timeout: boolean, flooded: boolean, missing: boolean, stdout: string, stderr: string}>}
 */
export function runProgram(command, args, { cwd, limit, env = {} }) {
  return new Promise((resolve) => {
    const own = Object.fromEntries(KEPT.filter((name) => process.env[name] !== undefined).map((name) => [name, process.env[name]]));
    const child = spawn(command, args, { cwd, env: { ...own, TMPDIR: cwd, LC_ALL: "C", ...env }, detached: true, stdio: ["ignore", "pipe", "pipe"] });
    const said = { stdout: [], stderr: [] };
    const result = { status: null, signal: null, timeout: false, flooded: false, missing: false };
    const endGroup = () => {
      try {
        process.kill(-child.pid, "SIGKILL");
      } catch {
        // The whole group is gone.
      }
    };
    const timer = setTimeout(() => {
      result.timeout = true;
      endGroup();
    }, limit);
    for (const [name, chunks] of Object.entries(said)) {
      let size = 0;
      child[name].on("data", (chunk) => {
        size += chunk.length;
        if (size <= MOST_OUTPUT) chunks.push(chunk);
        else if (!result.flooded) {
          result.flooded = true;
          endGroup();
        }
      });
    }
    const finish = () => {
      clearTimeout(timer);
      resolve({ ...result, stdout: Buffer.concat(said.stdout).toString(), stderr: Buffer.concat(said.stderr).toString() });
    };
    child.on("error", (failure) => {
      result.missing = true;
      said.stderr.push(Buffer.from(failure.message));
      finish();
    });
    child.on("exit", (status, signal) => {
      clearTimeout(timer);
      Object.assign(result, { status, signal });
      endGroup();
      // What a program left running outside its group could keep its output open for ever.
      setTimeout(() => [child.stdout, child.stderr].forEach((stream) => stream.destroy()), 2000).unref();
    });
    child.on("close", finish);
  });
}

/** Does `work` in a new folder that holds a copy of `files` and is removed afterwards. */
export async function inCopy(files, work) {
  const folder = mkdtempSync(join(tmpdir(), "check-"));
  try {
    for (const file of files) copyFileSync(file, join(folder, basename(file)));
    return await work(folder);
  } finally {
    rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
  }
}

const tools = new Map();
/** Whether a language tool answers on this machine. macOS has stubs of some tools that only say what to install. */
export function hasTool(command) {
  if (!tools.has(command)) tools.set(command, runProgram(command, ["--version"], { cwd: tmpdir(), limit: 60_000 }).then(({ status }) => status === 0));
  return tools.get(command);
}

/** A text without the spaces at the end of each line and the empty lines at its end. */
const trimmed = (text) => text.replace(/[^\S\n]+$/gm, "").replace(/\n+$/, "");
export const sameOutput = (given, expected) => trimmed(given) === trimmed(expected);

/** Each number once, in rising order. */
export const inOrder = (numbers) => [...new Set(numbers)].sort((a, b) => a - b);

/** The beginning of what a program said, for the notes of an outcome. */
export const beginning = (text) => text.trim().slice(0, 600);
