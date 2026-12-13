// The pull-requests family's Cordis plugin, mounted in an agent's preset: `pull_request_start`,
// `pull_request_list`, `pull_request_read`, and `pull_request_create`, with the descriptions and parameters of the
// tool library. Each git command runs through the `sandbox` service under the session's policy, as the repos
// family's do (../repos/git.mjs); the records, the numbers, and a delivery to an upstream are the engine's host's,
// reached as the bridge request `pull-requests` (host/pull-requests.mjs). What each tool does is operations.mjs;
// this file registers the tools and turns the family's errors into the runtime's.
import { readFileSync, realpathSync } from "node:fs";
import { importDsh } from "../../runtime/dsh.mjs";
import { findProgram } from "../code/python-plugin.mjs";
import { descriptionOf } from "../library.mjs";
import { gitArgv, runCommand } from "../repos/git.mjs";
import { parameterSchema } from "../schedule/plugin.mjs";
import { createPullRequest, listPullRequests, readPullRequest, startChange } from "./operations.mjs";
import { PullRequestError } from "./texts.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-pull-requests";

/** The tool registry, the sandbox that wraps git, and the bridge to the host. */
export const inject = ["tools", "sandbox", "littlewhale"];

/** The repository's root, which holds prompts/ and tools/. */
const ROOT = new URL("../../../", import.meta.url);

/** Each tool's library file, by id. */
export const LIBRARY = Object.fromEntries(["start", "list", "read", "create"].map((verb) => [`pull_request_${verb}`, `tools/littlewhale/other/pull-request-${verb}.json`]));

/** The tools that change nothing, which may run beside other calls. */
const READ_ONLY = new Set(["pull_request_list", "pull_request_read"]);

/**
 * The settings that keep the user's and the system's git configuration out of the tools' git: no hook, signing, or
 * alias of theirs runs, and git starts under a sandbox that cannot read the user's home.
 */
export const CONFIG_ENV = { GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };

/**
 * A git argv from `gitArgv` with `CONFIG_ENV` set: on a POSIX host its variables follow the env program's.
 * @param {string[]} argv
 * @param {string} [platform]
 * @returns {string[]}
 */
export function isolatedArgv(argv, platform = process.platform) {
  if (platform === "win32") return argv;
  return [argv[0], ...Object.entries(CONFIG_ENV).map(([key, value]) => `${key}=${value}`), ...argv.slice(1)];
}

/**
 * A tool's description and parameters, from its library file and its prompt.
 * @param {keyof typeof LIBRARY} id
 * @returns {{ description: string, parameters: Record<string, object> }}
 */
export function pullRequestTool(id) {
  const entry = JSON.parse(readFileSync(new URL(LIBRARY[id], ROOT), "utf8"));
  const description = descriptionOf(readFileSync(new URL(`prompts/${entry.prompt}`, ROOT), "utf8"));
  return { description, parameters: Object.fromEntries(entry.parameters.map((item) => [item.name, parameterSchema(item)])) };
}

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {{ environment: string, tools: string[], settings: { upstream: string | null, baseBranch: string, authorName: string, authorEmail: string, maxOpen: number | null } }} config
 */
export async function apply(ctx, config) {
  const [{ defineTool }, { HarnessError }] = await Promise.all([importDsh("core/tools/lib/index.js"), importDsh("llm/llm/lib/index.js")]);
  const environment = realpathSync(config.environment);
  let git = null;
  const gitProgram = () => (git ??= findProgram(["git"]) ?? "git");

  /** The calls' git and host, for one tool call. */
  const ioOf = (exec) => {
    const session = exec.agent?.session;
    const policy = ctx.get("sandboxPolicy")?.resolve(session ? { session } : {}) ?? { mode: "workspace-write", workspaceRoot: environment };
    return {
      environment,
      settings: config.settings,
      now: () => new Date(),
      async git(args, { cwd = environment } = {}) {
        let argv = isolatedArgv(gitArgv(gitProgram(), args));
        if (policy.mode !== "danger-full-access") argv = (await ctx.sandbox.confine(argv, policy, exec.signal)).argv;
        return runCommand({ argv, cwd, signal: exec.signal });
      },
      async host(op, params = {}) {
        try {
          return await ctx.littlewhale.hostRequest("pull-requests", { op, ...params });
        } catch (error) {
          throw new PullRequestError(error?.code ?? "HOST_FAILED", error?.message ?? String(error));
        }
      },
    };
  };

  const handlers = {
    pull_request_start: (_args, io) => startChange(io),
    pull_request_list: (args, io) => listPullRequests(io, args),
    pull_request_read: (args, io) => readPullRequest(io, args),
    pull_request_create: (args, io) => createPullRequest(io, args),
  };

  for (const id of config.tools) {
    const { description, parameters } = pullRequestTool(id);
    ctx.tools.register(
      defineTool({
        name: id,
        description,
        parameters,
        output: { schema: { type: "string" }, render: (_args, value) => [{ type: "text", text: value }] },
        isConcurrencySafe: () => READ_ONLY.has(id),
        async execute(args, exec) {
          try {
            return await handlers[id](args ?? {}, ioOf(exec));
          } catch (error) {
            if (error instanceof PullRequestError) throw new HarnessError(error.message, error.code);
            throw error;
          }
        },
      }),
    );
  }
}
