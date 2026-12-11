// The notebooks family's Cordis plugin, mounted in an agent's preset: Kilo Code's `notebook_read`,
// `notebook_edit`, and `notebook_execute` (MIT, commit 7c44bcc, src/kilocode/tool/notebook-host.ts), working on the
// `.ipynb` file itself where Kilo asks VS Code's editor. Paths resolve against the session's working folder; whether
// a path outside the environment may be used is the environment feature's to say, through the `paths` the family
// declares. `notebook_execute` runs a code cell in a Jupyter kernel host (kernel.mjs), one per session and notebook,
// started like every process the engine starts: wrapped by the `sandbox` service under the session's policy. The
// hosts end with their session and with the plugin.
import { existsSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, resolve } from "node:path";
import { importDsh } from "../../runtime/dsh.mjs";
import { findProgram } from "../code/python-plugin.mjs";
import { KernelError, KERNEL_SOURCE, RUN_TIMEOUT_MS, START_TIMEOUT_MS, startKernel } from "./kernel.mjs";
import {
  applyEdit, boundOutputs, cellView, checkRevision, EMPTY_NOTEBOOK, kindOf, kiloOutputs, LIMITS, MAX_SOURCE, NotebookError, outputsOfMessages, parseNotebook, readResult, render, revisionOf,
  serializeNotebook,
} from "./notebook.mjs";
import {
  alreadyExistsText, CANCELLED_TEXT, EDIT_DESCRIPTION, EDIT_PARAMETERS, EXECUTE_DESCRIPTION, EXECUTE_PARAMETERS, invalidArgumentsText, kernelDiedText, noKernelText, noParentText, notCodeText, notFoundText,
  notPythonText, PATH_TEXT, READ_DESCRIPTION, READ_PARAMETERS, runTimeoutText, startTimeoutText,
} from "./texts.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-notebooks";

/** The tool registry and the sandbox that wraps the kernel hosts. */
export const inject = ["tools", "sandbox"];

/** The longest path Kilo accepts (protocol.ts `Path`), and the longest revision (notebook-host.ts `Revision`). */
const MAX_PATH = 4096;
const MAX_REVISION = 200;

/** The program that sets a launch's variables on a POSIX host. */
const ENV_PROGRAM = "/usr/bin/env";

/** The variables a kernel host gets: unbuffered, UTF-8 output. */
const KERNEL_ENV = { PYTHONUNBUFFERED: "1", PYTHONIOENCODING: "utf-8" };

/**
 * The Python that runs Jupyter: the interpreter `jupyter`'s script names on its first line, else `python3`.
 * @param {string | null} jupyter  the absolute path of `jupyter`, when it is on the PATH
 * @param {(path: string) => string} [read]
 * @returns {string}
 */
export function jupyterPython(jupyter, read = (path) => readFileSync(path, "utf8").slice(0, 512)) {
  if (!jupyter) return "python3";
  let first;
  try {
    first = read(jupyter).split("\n")[0];
  } catch {
    return "python3";
  }
  const match = /^#!\s*(\S+)(?:\s+(\S+))?/.exec(first);
  if (!match) return "python3";
  if (match[1].endsWith("/env") && match[2]) return match[2];
  return /python[0-9.]*$/.test(match[1]) ? match[1] : "python3";
}

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {{ environment: string, tools: string[] }} config
 */
export async function apply(ctx, config) {
  const [{ defineTool }, { HarnessError }] = await Promise.all([importDsh("core/tools/lib/index.js"), importDsh("llm/llm/lib/index.js")]);
  const environment = realpathSync(config.environment);
  const text = { schema: { type: "string" }, render: (_args, value) => [{ type: "text", text: value }] };
  /** The Python that runs Jupyter's kernels, found once. */
  let python = null;
  /** Each session's kernels, by notebook path. */
  const kernels = new Map();

  const invalid = (tool, detail) => new HarnessError(invalidArgumentsText(tool, detail), "INVALID_ARGUMENTS");
  const failed = (error) => (error instanceof NotebookError ? new HarnessError(error.message, error.code.toUpperCase()) : error);

  /** The working folder a relative path resolves against. */
  const folderOf = async (exec) => (exec.agent && (await ctx.get("workingDirectory")?.ensure(exec.agent, exec.signal))) || environment;

  /** A path argument, checked as Kilo's `Path` is and resolved. */
  const pathOf = async (tool, value, exec) => {
    if (typeof value !== "string" || !value.length || value.length > MAX_PATH || value.includes("\0")) throw invalid(tool, PATH_TEXT);
    return isAbsolute(value) ? resolve(value) : resolve(await folderOf(exec), value);
  };
  const revisionArg = (tool, value) => {
    if (typeof value !== "string" || !value.length || value.length > MAX_REVISION) throw invalid(tool, `"expected_revision" must be a string of 1 to ${MAX_REVISION} characters`);
    return value;
  };
  const indexArg = (tool, value) => {
    if (!Number.isInteger(value) || value < 0) throw invalid(tool, `"index" must be a non-negative integer`);
    return value;
  };

  /** The notebook at a path, parsed. */
  const load = (path) => {
    let raw;
    try {
      raw = readFileSync(path, "utf8");
    } catch (error) {
      if (error?.code === "ENOENT" || error?.code === "ENOTDIR") throw new NotebookError("not_found", notFoundText(path));
      if (error?.code === "EISDIR") throw new NotebookError("invalid_path", `${path} is a folder, not a notebook.`);
      throw error;
    }
    return parseNotebook(raw);
  };

  const stopKernels = (session) => {
    const own = kernels.get(session);
    if (!own) return;
    for (const kernel of own.values()) kernel.close();
    kernels.delete(session);
  };
  ctx.on("session/disposed", (session) => stopKernels(String(session?.id)));
  ctx.on("dispose", () => {
    for (const session of [...kernels.keys()]) stopKernels(session);
  });

  /** The live kernel of a session's notebook, started when it has none. */
  const kernelFor = async (exec, path) => {
    const session = exec.agent?.session;
    const key = String(session?.id ?? "default");
    const own = kernels.get(key) ?? new Map();
    kernels.set(key, own);
    const known = own.get(path);
    if (known?.alive()) return known;
    const posix = process.platform !== "win32";
    python ??= jupyterPython(findProgram(["jupyter"]));
    let argv = [...(posix ? [ENV_PROGRAM, ...Object.entries(KERNEL_ENV).map(([k, v]) => `${k}=${v}`)] : []), python, "-u", "-c", KERNEL_SOURCE];
    const policy = ctx.get("sandboxPolicy")?.resolve(session ? { session } : {}) ?? { mode: "workspace-write", workspaceRoot: environment };
    if (policy.mode !== "danger-full-access") argv = (await ctx.sandbox.confine(argv, policy, exec.signal)).argv;
    const kernel = startKernel({ argv, cwd: dirname(path), env: posix ? process.env : { ...process.env, ...KERNEL_ENV }, startTimeoutMs: START_TIMEOUT_MS });
    own.set(path, kernel);
    return kernel;
  };

  if (config.tools.includes("notebook_read")) {
    ctx.tools.register(
      defineTool({
        name: "notebook_read",
        description: READ_DESCRIPTION,
        parameters: READ_PARAMETERS,
        output: text,
        async execute(args, exec) {
          const path = await pathOf("notebook_read", args.path, exec);
          try {
            return render(readResult(load(path), { path, includeOutputs: args.include_outputs === true }));
          } catch (error) {
            throw failed(error);
          }
        },
      }),
    );
  }

  if (config.tools.includes("notebook_edit")) {
    ctx.tools.register(
      defineTool({
        name: "notebook_edit",
        description: EDIT_DESCRIPTION,
        parameters: EDIT_PARAMETERS,
        output: text,
        async execute(args, exec) {
          const tool = "notebook_edit";
          const path = await pathOf(tool, args.path, exec);
          const { action } = args;
          if (typeof args.source === "string" && args.source.length > MAX_SOURCE) throw invalid(tool, `"source" must be at most ${MAX_SOURCE} characters`);
          if (typeof args.language === "string" && args.language.length > 200) throw invalid(tool, `"language" must be at most 200 characters`);
          try {
            if (action === "create") {
              if (existsSync(path)) throw new NotebookError("already_exists", alreadyExistsText(path));
              const folder = dirname(path);
              if (!existsSync(folder) || !statSync(folder).isDirectory()) throw new NotebookError("not_found", noParentText(folder));
              const notebook = structuredClone(EMPTY_NOTEBOOK);
              writeFileSync(path, serializeNotebook(notebook), { flag: "wx" });
              return render({ operation: "edit", path, revision: revisionOf(notebook), index: 0, action });
            }
            // Kilo's cellEdit (notebook-host.ts): which fields each action needs.
            if (action === "delete" && (args.expected_revision === undefined || args.index === undefined)) {
              throw invalid(tool, `the "delete" action requires both "expected_revision" and "index"`);
            }
            if (action !== "delete" && (args.kind === undefined || args.source === undefined || args.expected_revision === undefined || args.index === undefined)) {
              throw invalid(tool, `the "${action}" action requires "kind", "source", "expected_revision", and "index"`);
            }
            const expected = revisionArg(tool, args.expected_revision);
            const index = indexArg(tool, args.index);
            const notebook = load(path);
            checkRevision(notebook, expected);
            const at = applyEdit(notebook, { action, index, kind: args.kind, language: args.language, source: args.source });
            writeFileSync(path, serializeNotebook(notebook));
            return render({
              operation: "edit", path, revision: revisionOf(notebook), index, action,
              ...(at === null ? {} : { cell: cellView(notebook, at).cell }),
            });
          } catch (error) {
            throw failed(error);
          }
        },
      }),
    );
  }

  if (config.tools.includes("notebook_execute")) {
    ctx.tools.register(
      defineTool({
        name: "notebook_execute",
        description: EXECUTE_DESCRIPTION,
        parameters: EXECUTE_PARAMETERS,
        output: text,
        async execute(args, exec) {
          const tool = "notebook_execute";
          const path = await pathOf(tool, args.path, exec);
          const expected = revisionArg(tool, args.expected_revision);
          const index = indexArg(tool, args.index);
          try {
            const before = load(path);
            checkRevision(before, expected);
            if (index >= before.cells.length) throw new NotebookError("invalid_cell", `cell index ${index} is out of range; the notebook has ${before.cells.length} cells.`, { index });
            const cell = before.cells[index];
            const { kind, language } = kindOf(before, cell);
            if (cell.cell_type !== "code") throw new NotebookError("invalid_cell", notCodeText(index, cell.cell_type), { index });
            if (language !== "python") throw new NotebookError("unsupported", notPythonText(language));
            const source = cellView(before, index).cell.source;
            let answer;
            try {
              const kernel = await kernelFor(exec, path);
              await kernel.ready;
              answer = await kernel.run(source, { timeoutMs: RUN_TIMEOUT_MS, signal: exec.signal });
            } catch (error) {
              if (!(error instanceof KernelError)) throw error;
              stopKernel(exec, path);
              if (error.kind === "start-timeout") throw new NotebookError("timeout", startTimeoutText(START_TIMEOUT_MS / 1000));
              if (error.kind === "run-timeout") throw new NotebookError("timeout", runTimeoutText(RUN_TIMEOUT_MS / 60_000));
              if (error.kind === "cancelled") throw new NotebookError("cancelled", CANCELLED_TEXT);
              if (error.kind === "no-kernel") throw new NotebookError("no_kernel", noKernelText(error.message));
              throw new NotebookError("execution_failed", kernelDiedText(error.message));
            }
            if (answer.failure) throw new NotebookError("execution_failed", answer.failure);
            // The cell must not have changed while it ran (Kilo's extension checks the same).
            const after = load(path);
            checkRevision(after, expected);
            const outputs = outputsOfMessages(answer.messages ?? [], answer.execution_count ?? null);
            after.cells[index] = { ...after.cells[index], execution_count: answer.execution_count ?? null, outputs };
            writeFileSync(path, serializeNotebook(after));
            const bounded = boundOutputs(kiloOutputs(outputs), { total: LIMITS.totalOutputBytes });
            return render({
              operation: "execute", path, revision: revisionOf(after), index, status: answer.status === "ok" ? "success" : "error", outputs: bounded.outputs,
              ...(bounded.truncated ? { truncated: true } : {}),
            });
          } catch (error) {
            throw failed(error);
          }
        },
      }),
    );
  }

  /** End one notebook's kernel, so the next run starts another. */
  function stopKernel(exec, path) {
    const own = kernels.get(String(exec.agent?.session?.id ?? "default"));
    own?.get(path)?.close();
    own?.delete(path);
  }
}

