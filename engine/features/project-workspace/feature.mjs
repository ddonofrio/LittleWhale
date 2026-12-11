// The project-workspace feature: what "the project" is to a node. The environment's folder is the project's root;
// each session works in a directory inside it, which the client reads and moves with the `working-directory`
// command, never outside the folder or through a link that leads out. Its one option, `worktrees`, lets an agent
// move into a git worktree of the project (the worktrees family's tools). The rules are rule.mjs; plugin.mjs
// applies them in the runtime.
import { optionTable } from "../token-budget/agents.mjs";

/** The plugin's file URL, as the patch names it. */
export const PLUGIN = new URL("./plugin.mjs", import.meta.url).href;

export default {
  id: "project-workspace",
  title: "Project folder",
  summary: "The environment's folder is the project; each session works in a folder inside it, and may move into a git worktree.",
  options: [
    {
      id: "worktrees",
      kind: "toggle",
      perAgent: true,
      label: "Worktrees",
      help: "On: an agent that has enter_worktree may move into a git worktree of the project, a checkout on a new branch under .agents/worktrees, and come back with exit_worktree. Off: enter_worktree is refused.",
      presets: { littlewhale: false, deepseek: false, kilo: false, unsloth: false },
      from: {
        deepseek: "experimental worktree and tool-worktree plugins, in no profile",
        kilo: "worktrees only through the VS Code agent manager",
        unsloth: "none",
      },
    },
  ],
  behaviors: [
    { id: "set-directory", text: "The client's working-directory command moves a session to a subfolder, and the next read of a relative path resolves there.", on: "scripted" },
    { id: "outside-refused", text: "A working directory outside the folder, or through a link inside it that leads out, is refused and the session stays where it was.", on: "scripted" },
    { id: "worktree-enter-exit", text: "With worktrees on, enter_worktree creates a branch and a checkout, later writes land in it, and exit_worktree returns and keeps the branch.", on: "scripted" },
    { id: "worktrees-off", text: "With worktrees off, enter_worktree is refused with a sentence and no branch is created.", on: "scripted" },
  ],
  /**
   * The root row of the plugin: the folder, and the harness's and each agent's options.
   * @param {{ definition: { agents: { id: string }[] }, options: { worktrees: boolean }, optionsFor: (agent: object) => { worktrees: boolean }, paths: { environment: string } }} input
   */
  compile({ definition, options, optionsFor, paths }) {
    return { root: [{ id: "littlewhale-project-workspace", name: PLUGIN, config: { folder: paths.environment, table: optionTable({ definition, options, optionsFor }) } }] };
  },
};
