// Running git for the repos family: one command, wrapped by the `sandbox` service under the session's policy like
// every process the engine starts (the os-sandbox feature's launcher, when it is mounted, gives it the
// process-environment feature's variables and limits and the network-egress feature's proxy), with no input and
// no terminal prompt, its stdout and stderr kept apart. A cancel kills it and what it started. It decides nothing.
import { spawn } from "node:child_process";

/** The program that sets a launch's variables on a POSIX host. */
const ENV_PROGRAM = "/usr/bin/env";

/** Git never asks for credentials on a terminal it does not have; a clone that needs them fails at once. */
export const GIT_ENV = { GIT_TERMINAL_PROMPT: "0", GIT_ASKPASS: "", SSH_ASKPASS: "" };

/**
 * The argv of a git command before the sandbox wraps it.
 * @param {string} git  the program
 * @param {string[]} args
 * @param {string} [platform]
 * @returns {string[]}
 */
export function gitArgv(git, args, platform = process.platform) {
  return platform === "win32" ? [git, ...args] : [ENV_PROGRAM, ...Object.entries(GIT_ENV).map(([key, value]) => `${key}=${value}`), git, ...args];
}

/**
 * Run an argv to its end.
 * @param {{ argv: string[], cwd: string, signal?: AbortSignal }} input
 * @returns {Promise<{ exitCode: number | null, stdout: string, stderr: string }>}
 */
export function runCommand({ argv, cwd, signal }) {
  return new Promise((resolve, reject) => {
    const child = spawn(argv[0], argv.slice(1), {
      cwd,
      env: process.platform === "win32" ? { ...process.env, ...GIT_ENV } : process.env,
      stdio: ["ignore", "pipe", "pipe"],
      detached: process.platform !== "win32",
    });
    let stdout = "";
    let stderr = "";
    const kill = () => {
      try {
        if (process.platform !== "win32" && child.pid) process.kill(-child.pid, "SIGKILL");
        else child.kill("SIGKILL");
      } catch {
        // Already gone.
      }
    };
    if (signal?.aborted) kill();
    else signal?.addEventListener("abort", kill, { once: true });
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (text) => (stdout += text));
    child.stderr.on("data", (text) => (stderr += text));
    child.once("error", (error) => {
      signal?.removeEventListener("abort", kill);
      reject(error);
    });
    child.once("close", (exitCode) => {
      signal?.removeEventListener("abort", kill);
      resolve({ exitCode, stdout, stderr });
    });
  });
}
