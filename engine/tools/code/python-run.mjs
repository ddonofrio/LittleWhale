// One run of a `python` call's process: spawn the argv the sandbox gave, with no input, its stderr merged into its
// stdout in the order written, and collect the output (python.mjs `outputCollector`). The process leads a group of
// its own, so a time-out or a cancel kills it and everything it started, as Unsloth Studio's drain does
// (AGPL-3.0, commit 2453070, tools.py `_drain_process_output`, `_killpg_captured`). It decides nothing about the
// output.
import { spawn } from "node:child_process";
import { outputCollector } from "./python.mjs";

/**
 * Run a process to its end, its time-out, or its cancel.
 * @param {{ argv: string[], cwd: string, timeoutMs: number, signal?: AbortSignal, env?: NodeJS.ProcessEnv }} input
 * @returns {Promise<{ output: string, exitCode: number | null, signal: string | null, timedOut: boolean, cancelled: boolean }>}
 */
export function runProcess({ argv, cwd, timeoutMs, signal, env = process.env }) {
  return new Promise((resolve, reject) => {
    const collector = outputCollector();
    let timedOut = false;
    let cancelled = false;
    let child;
    try {
      child = spawn(argv[0], argv.slice(1), { cwd, env, stdio: ["ignore", "pipe", "pipe"], detached: process.platform !== "win32" });
    } catch (error) {
      reject(error);
      return;
    }
    const kill = () => {
      try {
        if (process.platform !== "win32" && child.pid) process.kill(-child.pid, "SIGKILL");
        else child.kill("SIGKILL");
      } catch {
        // Already gone.
      }
    };
    const timer = setTimeout(() => {
      timedOut = true;
      kill();
    }, timeoutMs);
    const onAbort = () => {
      cancelled = true;
      kill();
    };
    if (signal?.aborted) onAbort();
    else signal?.addEventListener("abort", onAbort, { once: true });
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (text) => collector.add(text));
    child.stderr.on("data", (text) => collector.add(text));
    child.once("error", (error) => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      reject(error);
    });
    child.once("close", (exitCode, exitSignal) => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      // A grandchild that kept the pipes open was waited for; one that left them is killed with the group.
      kill();
      resolve({ output: collector.text(), exitCode, signal: exitSignal, timedOut, cancelled });
    });
  });
}
