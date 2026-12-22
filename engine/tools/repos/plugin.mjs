// The repos family's Cordis plugin, mounted in an agent's preset: Kilo Code's `repo_clone` (MIT, commit 7c44bcc,
// packages/opencode/src/tool/repo_clone.ts) and `repo_overview` (src/kilocode/tool/repo-overview.ts). The cache is
// the environment's `.littlewhale/repos`; a clone's git commands run through the `sandbox` service under the
// session's policy (git.mjs), after the remote's host passes the network-egress feature's website policy when the
// family's compile passed one. `repo_overview` reads a folder (cache.mjs, overview.mjs) and asks git, unconfined and
// offline, for the branch and HEAD of a checkout.
import { execFile } from "node:child_process";
import { readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import { importDsh } from "../../runtime/dsh.mjs";
import { makeOwnFolder } from "../../own-folder.mjs";
import { hostnameAllowed, isMetadataHost, normalizeList } from "../../features/network-egress/rule.mjs";
import { findProgram } from "../code/python-plugin.mjs";
import { CacheError, cloneText, createLocks, ensureRepository } from "./cache.mjs";
import { gitArgv, runCommand } from "./git.mjs";
import { DEPENDENCY_FILES, depthOf, EITHER_TEXT, ecosystems, entrypoints, notClonedText, notDirectoryText, notFoundText, overviewText, packageManager, structure } from "./overview.mjs";
import { cachePath, hostnameOf, INVALID_REFERENCE_TEXT, parseReference, parseRemote, REPOS_FOLDER, RepositoryError, validateBranch } from "./repository.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-repos";

/** The tool registry and the sandbox that wraps git. */
export const inject = ["tools", "sandbox"];

/** The repository's root, which holds prompts/. */
const ROOT = new URL("../../../", import.meta.url);

/** A Kilo description: its prompt file's body, without its front matter and "Parameters" section. */
const describe = (file) => readFileSync(new URL(`prompts/vendor/kilo/tools/${file}`, ROOT), "utf8").replace(/^---\n[\s\S]*?\n---\n/, "").split(/\n## Parameters\b/)[0].trim();

/**
 * repo_clone's description: Kilo's, with its data folder named as the folder this port keeps the cache in.
 * @returns {string}
 */
export function cloneDescription() {
  const kilo = describe("repo-clone.md");
  const from = "into Kilo's managed cache under the data directory";
  if (!kilo.includes(from)) throw new Error(`The description in repo-clone.md no longer says "${from}"; update engine/tools/repos/plugin.mjs.`);
  return kilo.replace(from, `into the managed cache inside the working folder (${REPOS_FOLDER})`);
}

/** The tools' parameters (repo_clone.ts, repo-overview.ts). */
export const CLONE_PARAMETERS = {
  repository: { type: "string", required: true, description: "Repository to clone, as a git URL, host/path reference, or GitHub owner/repo shorthand" },
  refresh: { type: "boolean", description: "When true, fetches the latest remote state into the managed cache" },
  branch: { type: "string", description: "Branch or ref to clone and inspect" },
};
export const OVERVIEW_PARAMETERS = {
  repository: { type: "string", description: "Cached repository to inspect, as a git URL, host/path reference, or GitHub owner/repo shorthand" },
  path: { type: "string", description: "Directory path to inspect instead of a cached repository" },
  depth: { type: "number", description: "Maximum structure depth to include. Defaults to 3." },
};

/**
 * Why the website policy refuses a remote's host, in the network-egress feature's words, or null.
 * @param {import("./repository.mjs").Reference} reference
 * @param {{ allowed: string[], blocked: string[] }} policy  normalized
 * @returns {string | null}
 */
export function hostRefusal(reference, policy) {
  const host = hostnameOf(reference);
  if (isMetadataHost(host)) return `Blocked: ${host} is a cloud-metadata host.`;
  if (!hostnameAllowed(host, policy)) return `Blocked: website access policy disallows ${host}.`;
  return null;
}

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {{ environment: string, tools: string[], website: { allowed: string[], blocked: string[] } | null }} config
 */
export async function apply(ctx, config) {
  const [{ defineTool }, { HarnessError }] = await Promise.all([importDsh("core/tools/lib/index.js"), importDsh("llm/llm/lib/index.js")]);
  const environment = realpathSync(config.environment);
  const cacheRoot = join(environment, REPOS_FOLDER);
  const text = { schema: { type: "string" }, render: (_args, value) => [{ type: "text", text: value }] };
  const locks = createLocks();
  const policy = config.website ? { allowed: normalizeList(config.website.allowed), blocked: normalizeList(config.website.blocked) } : null;
  let git = null;
  const gitProgram = () => (git ??= findProgram(["git"]) ?? "git");

  if (config.tools.includes("repo_clone")) {
    ctx.tools.register(
      defineTool({
        name: "repo_clone",
        description: cloneDescription(),
        parameters: CLONE_PARAMETERS,
        output: text,
        async execute(args, exec) {
          try {
            const reference = parseRemote(args.repository);
            if (args.branch) validateBranch(args.branch);
            const refusal = policy ? hostRefusal(reference, policy) : null;
            if (refusal) throw new HarnessError(refusal, "BLOCKED");
            makeOwnFolder(environment, REPOS_FOLDER);
            const session = exec.agent?.session;
            const sandboxPolicy = ctx.get("sandboxPolicy")?.resolve(session ? { session } : {}) ?? { mode: "workspace-write", workspaceRoot: environment };
            const run = async (gitArgs, { cwd }) => {
              let argv = gitArgv(gitProgram(), gitArgs);
              if (sandboxPolicy.mode !== "danger-full-access") {
                argv = (await ctx.sandbox.confine(argv, { ...sandboxPolicy, additionalWritableRoots: [...(sandboxPolicy.additionalWritableRoots ?? []), cacheRoot] }, exec.signal)).argv;
              }
              return runCommand({ argv, cwd, signal: exec.signal });
            };
            const result = await ensureRepository({ reference, refresh: args.refresh === true, branch: args.branch || undefined, root: cacheRoot, git: run, locks });
            return cloneText(result);
          } catch (error) {
            if (error instanceof RepositoryError || error instanceof CacheError) throw new HarnessError(error.message, error instanceof CacheError ? `${error.operation.toUpperCase()}_FAILED` : "INVALID_REPOSITORY");
            throw error;
          }
        },
      }),
    );
  }

  if (config.tools.includes("repo_overview")) {
    /** One git query in a folder, unconfined: it reads the checkout only. */
    const ask = (gitArgs, cwd) => new Promise((done) => {
      execFile(gitProgram(), gitArgs, { cwd, timeout: 10_000 }, (error, stdout) => done(error ? undefined : stdout.trim() || undefined));
    });
    const list = (folder) => {
      try {
        return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
          const path = join(folder, entry.name);
          try {
            return [{ name: entry.name, path, directory: statSync(path).isDirectory() }];
          } catch {
            return [];
          }
        });
      } catch {
        return [];
      }
    };
    ctx.tools.register(
      defineTool({
        name: "repo_overview",
        description: describe("repo-overview.md"),
        parameters: OVERVIEW_PARAMETERS,
        output: text,
        async execute(args, exec) {
          let target;
          if (args.path) {
            const cwd = (exec.agent && (await ctx.get("workingDirectory")?.ensure(exec.agent, exec.signal))) || environment;
            target = { path: isAbsolute(args.path) ? resolve(args.path) : resolve(cwd, args.path), repository: args.repository };
          } else {
            if (!args.repository) throw new HarnessError(EITHER_TEXT, "INVALID_ARGUMENTS");
            const parsed = parseReference(args.repository);
            if (!parsed) throw new HarnessError(INVALID_REFERENCE_TEXT, "INVALID_REPOSITORY");
            // As Kilo does, a repository named here is its branchless clone.
            target = { repository: parsed.label, path: cachePath(cacheRoot, parsed) };
          }
          const depth = depthOf(args.depth);
          let info;
          try {
            info = statSync(target.path);
          } catch {
            throw new HarnessError(target.repository && !args.path ? notClonedText(target.repository) : notFoundText(target.path), "NOT_FOUND");
          }
          if (!info.isDirectory()) throw new HarnessError(notDirectoryText(target.path), "NOT_DIRECTORY");
          const topLevel = new Set(list(target.path).map((entry) => entry.name));
          let packageJson = {};
          if (topLevel.has("package.json")) {
            try {
              packageJson = JSON.parse(readFileSync(join(target.path, "package.json"), "utf8")) ?? {};
            } catch {
              packageJson = {};
            }
          }
          const [branch, head] = await Promise.all([ask(["symbolic-ref", "--quiet", "--short", "HEAD"], target.path), ask(["rev-parse", "HEAD"], target.path)]);
          return overviewText({
            path: target.path,
            repository: target.repository,
            branch,
            head,
            ecosystems: ecosystems(topLevel),
            packageManager: packageManager(topLevel),
            dependencyFiles: DEPENDENCY_FILES.filter((file) => topLevel.has(file)),
            entrypoints: entrypoints(topLevel, packageJson && typeof packageJson === "object" ? packageJson : {}),
            structure: structure(target.path, depth, list),
          });
        },
      }),
    );
  }
}
