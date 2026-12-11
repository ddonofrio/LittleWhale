// The project-workspace feature's Cordis plugin, at the root of a node. It answers the client's `working-directory`
// command over DeepSeek Harness's `workingDirectory` service: without a path it gives the session's directory; with
// one it checks it (rule.mjs, links resolved) and moves the session there, which DeepSeek Harness records in the log
// and tells the model. It refuses enter_worktree, on `tools/pre-execute`, for an agent whose `worktrees` is off.
import { resolveLinks } from "../environment/plugin.mjs";
import { agentOptions } from "../token-budget/agents.mjs";
import { checkDirectory, refusesWorktree, worktreesOffText } from "./rule.mjs";

/** Cordis plugin name. */
export const name = "littlewhale-project-workspace";

/** The bridge, the live agents, the working-directory service, the presets, and the tool registry. */
export const inject = ["littlewhale", "agents", "workingDirectory", "agentPresets", "tools"];

/** A command's refusal, with a code the host passes on. */
function refusal(message, code) {
  return Object.assign(new Error(message), { code });
}

/**
 * @param {import("@deepseek-ai/cordis").Context} ctx
 * @param {{ folder: string, table: { options: { worktrees: boolean }, agents: Record<string, { worktrees: boolean }> } }} config
 */
export function apply(ctx, config) {
  const optionsOf = agentOptions(ctx, config.table);

  const stop = ctx.littlewhale.command("working-directory", async ({ session, path } = {}) => {
    const agent = ctx.agents.get(String(session ?? ""));
    if (!agent) throw refusal(`No live agent has the session "${session}".`, "UNKNOWN_SESSION");
    const current = ctx.workingDirectory.get(agent.session);
    if (path === undefined) return { session: String(session), directory: current };
    const checked = checkDirectory({ path, folder: config.folder, current, real: resolveLinks });
    if (!checked.ok) throw refusal(checked.error, "REFUSED");
    try {
      return { session: String(session), directory: await ctx.workingDirectory.set(agent, checked.path) };
    } catch (error) {
      if (error?.code === "WORKING_DIRECTORY_NOT_FOUND") throw refusal(`The working directory cannot be ${path}: no such folder exists. Create it first, or choose another.`, "REFUSED");
      throw error;
    }
  });
  ctx.effect(() => stop, "littlewhale-project-workspace.command");

  ctx.on("tools/pre-execute", (exec, next) => {
    const worktrees = exec.agent ? optionsOf(exec.agent).worktrees : config.table.options.worktrees;
    if (refusesWorktree(exec.name, Boolean(worktrees))) return { kind: "deny", reason: worktreesOffText(exec.name) };
    return next();
  });
}
