// The code family's `python` tool, a Cordis plugin mounted in an agent's preset. Ported from Unsloth Studio
// (AGPL-3.0, commit 2453070), studio/backend/core/inference/tools.py `_python_exec`: the code is written to a
// scratch script in the session's working folder and run as `python -u <script>`, a process the engine starts the
// way it starts a shell command: wrapped by the `sandbox` service (the os-sandbox feature's launcher when it is
// mounted, which applies the process-environment feature's variables and limits and the network-egress feature's
// proxy; DeepSeek Harness's own sandbox otherwise), under the session's sandbox policy. Before it runs, the code is
// screened by the shell-command-policy feature's screen when that feature screens this agent's code. Each session
// has its own packages folder; the run's output (stderr merged), its exit code, its time-out, and the files it
// created become the result (python.mjs), and the created files reach the client as a `show` event. The result
// then passes the features that bound tool results, like any other.
import { randomBytes } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { importDsh } from "../../runtime/dsh.mjs";
import { makeOwnFolder } from "../../own-folder.mjs";
import { fileShow } from "../../runtime/shown-files.mjs";
import { FALLBACK_NOTE } from "../../features/os-sandbox/rule.mjs";
import { SCREEN_FAILED, screenCode, unsafeCodeText } from "../../features/shell-command-policy/screen.mjs";
import { snapshotFiles } from "./python-files.mjs";
import { runProcess } from "./python-run.mjs";
import { CODING_TEXT, codingAllowed, createdFiles, NO_CODE_TEXT, PACKAGES_FOLDER, packagesEnv, PYTHON_TIMEOUT_SECONDS, pythonDescription, resultOf, RUN_ENV, SCRATCH_PREFIX } from "./python.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-python";

/** The tool registry and the sandbox that wraps every process the engine starts. */
export const inject = ["tools", "sandbox"];

/** The repository's root, which holds prompts/. */
const ROOT = new URL("../../../", import.meta.url);

/** The tool's parameters, from its library file (tools/vendor/unsloth-studio/code/python.json). */
export const PARAMETERS = { code: { type: "string", required: true, description: "The Python code to run" } };

/** The program that sets a launch's variables on a POSIX host. */
const ENV_PROGRAM = "/usr/bin/env";

/**
 * The absolute path of the first of the programs found on the PATH, or null.
 * @param {string[]} names
 * @returns {string | null}
 */
export function findProgram(names) {
  for (const program of names) {
    try {
      const found = execFileSync(process.platform === "win32" ? "where" : "/bin/sh", process.platform === "win32" ? [program] : ["-c", `command -v ${program}`], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).split(/\r?\n/)[0].trim();
      if (found) return found;
    } catch {
      // Not on the PATH; try the next one.
    }
  }
  return null;
}

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {{ environment: string, programs: string[], screen: boolean, blockedCommands: string[] }} config
 */
export async function apply(ctx, config) {
  const [{ defineTool }, { HarnessError }] = await Promise.all([importDsh("core/tools/lib/index.js"), importDsh("llm/llm/lib/index.js")]);
  const environment = realpathSync(config.environment);
  const python = findProgram(config.programs);
  const description = pythonDescription(readFileSync(new URL("prompts/vendor/unsloth-studio/tools/python.md", ROOT), "utf8"), process.platform);

  ctx.tools.register(
    defineTool({
      name: "python",
      description,
      parameters: PARAMETERS,
      output: { schema: { type: "string" }, render: (_args, value) => [{ type: "text", text: value }] },
      async execute(args, exec) {
        const code = typeof args.code === "string" ? args.code : "";
        if (!code.trim()) throw new HarnessError(NO_CODE_TEXT, "NO_CODE");
        if (!codingAllowed(code)) throw new HarnessError(CODING_TEXT, "CODING_REFUSED");
        if (!python) throw new HarnessError(`no Python interpreter (${config.programs.join(", ")}) is on this machine's PATH.`, "NO_PYTHON");
        if (config.screen) {
          const found = await screenCode(code, config.blockedCommands);
          if (found.failed) throw new HarnessError(SCREEN_FAILED, "SCREEN_FAILED");
          if (found.reasons?.length) throw new HarnessError(unsafeCodeText(found.reasons), "UNSAFE_CODE");
        }

        const session = exec.agent?.session;
        const cwd = (exec.agent && (await ctx.get("workingDirectory")?.ensure(exec.agent, exec.signal))) || environment;
        const packagesFolder = `${PACKAGES_FOLDER}/${session?.id ?? "default"}`;
        const packages = join(environment, packagesFolder);
        const hadPackages = existsSync(packages);
        makeOwnFolder(environment, packagesFolder, { mode: 0o700 });
        const scratch = join(cwd, `${SCRATCH_PREFIX}${randomBytes(6).toString("hex")}.py`);
        const before = snapshotFiles(cwd);
        writeFileSync(scratch, code, { mode: 0o600 });
        try {
          const variables = { ...RUN_ENV, ...packagesEnv(packages, hadPackages) };
          const posix = process.platform !== "win32";
          let argv = [...(posix ? [ENV_PROGRAM, ...Object.entries(variables).map(([key, value]) => `${key}=${value}`)] : []), python, "-u", scratch];
          const policy = ctx.get("sandboxPolicy")?.resolve(session ? { session } : {}) ?? { mode: "workspace-write", workspaceRoot: environment };
          if (policy.mode !== "danger-full-access") argv = (await ctx.sandbox.confine(argv, { ...policy, mode: policy.mode }, exec.signal)).argv;
          const run = await runProcess({ argv, cwd, timeoutMs: PYTHON_TIMEOUT_SECONDS * 1000, signal: exec.signal, env: posix ? process.env : { ...process.env, ...variables } });
          const created = createdFiles(before, snapshotFiles(cwd), relative(cwd, scratch).split("\\").join("/"));
          if (created.files.length) {
            const show = await fileShow({ session: session?.id, base: cwd, files: created.files.map((file) => ({ path: file.path })) });
            if (show) ctx.get("littlewhale")?.emit("show", show);
          }
          const result = resultOf({ ...run, timeoutSeconds: PYTHON_TIMEOUT_SECONDS });
          const plan = exec.agent ? ctx.get("littlewhaleSandbox")?.planOf?.(exec) : null;
          const text = plan?.fellBack ? `${result.text.replace(/\n*$/, "")}\n${FALLBACK_NOTE}` : result.text;
          if (result.error) throw new HarnessError(text, run.timedOut ? "PYTHON_TIMEOUT" : "ABORTED");
          return text;
        } finally {
          rmSync(scratch, { force: true });
        }
      },
    }),
  );
}
