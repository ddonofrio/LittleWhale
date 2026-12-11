// One notebook's kernel host process (kernel.py, or a stand-in a test gives): started from an argv the caller has
// already wrapped in the sandbox, it answers one JSON line when its kernel is ready and one per cell it runs. This
// module speaks that protocol: it waits for readiness within a time limit, runs cells one at a time, bounds each
// run, and reports a process that ended. It decides nothing about notebooks.
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";

/** kernel.py's source, which the host runs with `python -c` so the sandboxed process reads no engine file. */
export const KERNEL_SOURCE = readFileSync(new URL("./kernel.py", import.meta.url), "utf8");

/**
 * How long a kernel may take to start: Kilo's extension waits min(the run's time-out, 60 s) for an execution to
 * start (the scouts' report of `adapter.ts`).
 */
export const START_TIMEOUT_MS = 60_000;

/** How long one cell may run: Kilo's extension's overall limit of 9 minutes. */
export const RUN_TIMEOUT_MS = 9 * 60_000;

/** The last characters of the host's stderr kept to explain a failure. */
const STDERR_TAIL = 4000;

/** A kernel failure: `kind` is `start-timeout`, `no-kernel`, `run-timeout`, `died`, or `cancelled`. */
export class KernelError extends Error {
  /**
   * @param {string} kind
   * @param {string} detail
   */
  constructor(kind, detail) {
    super(detail);
    this.name = "KernelError";
    this.kind = kind;
  }
}

/**
 * Start a kernel host.
 * @param {{ argv: string[], cwd: string, env?: NodeJS.ProcessEnv, startTimeoutMs?: number }} input
 * @returns {{ ready: Promise<{ language: string }>, run: (code: string, options?: { timeoutMs?: number, signal?: AbortSignal }) => Promise<{ status: string, execution_count: number | null, messages: object[], failure?: string }>, close: () => void, alive: () => boolean }}
 */
export function startKernel({ argv, cwd, env = process.env, startTimeoutMs = START_TIMEOUT_MS }) {
  const child = spawn(argv[0], argv.slice(1), { cwd, env, stdio: ["pipe", "pipe", "pipe"], detached: process.platform !== "win32" });
  let stderr = "";
  let buffer = "";
  let exited = false;
  let nextId = 1;
  /** The request waiting for its answer: one at a time. */
  let pending = null;
  let queue = Promise.resolve();
  const ready = Promise.withResolvers();
  ready.promise.catch(() => {});

  const close = () => {
    if (exited) return;
    try {
      if (process.platform !== "win32" && child.pid) process.kill(-child.pid, "SIGKILL");
      else child.kill("SIGKILL");
    } catch {
      // Already gone.
    }
  };
  const tail = () => stderr.trim().slice(-STDERR_TAIL);
  const startTimer = setTimeout(() => {
    ready.reject(new KernelError("start-timeout", `no answer within ${Math.round(startTimeoutMs / 1000)} seconds`));
    close();
  }, startTimeoutMs);

  const onLine = (line) => {
    let value;
    try {
      value = JSON.parse(line);
    } catch {
      return;
    }
    if (value && "ready" in value && !("id" in value)) {
      clearTimeout(startTimer);
      if (value.ready) ready.resolve({ language: value.language ?? "python" });
      else ready.reject(new KernelError("no-kernel", value.error ?? "the kernel did not start"));
      return;
    }
    if (pending && value?.id === pending.id) {
      const done = pending;
      pending = null;
      done.resolve(value);
    }
  };

  child.stdout.setEncoding("utf8");
  child.stderr.setEncoding("utf8");
  child.stdout.on("data", (text) => {
    buffer += text;
    let at;
    while ((at = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, at);
      buffer = buffer.slice(at + 1);
      if (line.trim()) onLine(line);
    }
  });
  child.stderr.on("data", (text) => {
    stderr = (stderr + text).slice(-STDERR_TAIL * 2);
  });
  child.stdin.on("error", () => {});
  const ended = (detail) => {
    if (exited) return;
    exited = true;
    clearTimeout(startTimer);
    ready.reject(new KernelError("no-kernel", detail || "the kernel host ended before its kernel was ready"));
    if (pending) {
      const done = pending;
      pending = null;
      done.reject(new KernelError("died", detail));
    }
  };
  child.once("error", (error) => ended(error.message));
  child.once("close", (code, signal) => ended(tail() || (signal ? `it was stopped by ${signal}` : `it exited with code ${code}`)));

  /**
   * Run one cell's code.
   * @param {string} code
   * @param {{ timeoutMs?: number, signal?: AbortSignal }} [options]
   */
  const run = (code, { timeoutMs = RUN_TIMEOUT_MS, signal } = {}) => {
    const turn = queue.then(async () => {
      await ready.promise;
      if (exited) throw new KernelError("died", tail());
      const answer = Promise.withResolvers();
      pending = { id: nextId++, ...answer };
      const timer = setTimeout(() => answer.reject(new KernelError("run-timeout", "")), timeoutMs);
      const onAbort = () => answer.reject(new KernelError("cancelled", ""));
      if (signal?.aborted) onAbort();
      else signal?.addEventListener("abort", onAbort, { once: true });
      child.stdin.write(`${JSON.stringify({ id: pending.id, code })}\n`);
      try {
        return await answer.promise;
      } catch (error) {
        // A run that was stopped leaves the kernel busy: it is ended, and the next run starts another.
        if (error.kind === "run-timeout" || error.kind === "cancelled") close();
        throw error;
      } finally {
        clearTimeout(timer);
        signal?.removeEventListener("abort", onAbort);
        pending = null;
      }
    });
    queue = turn.catch(() => {});
    return turn;
  };

  return { ready: ready.promise, run, close, alive: () => !exited };
}
