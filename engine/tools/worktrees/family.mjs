// The worktrees family: `enter_worktree` and `exit_worktree`, on DeepSeek Harness's experimental `worktree` service
// and `tool-worktree` plugin, mounted in the agent's preset inside a group that holds the service. A worktree is a git checkout on a new branch in
// `.agents/worktrees/<name>` under the checkout the session works in; entering one moves the session's working
// directory there, and leaving returns it. The tools need git, and an environment that is a git checkout.

export default {
  id: "worktrees",
  title: "Worktrees",
  tools: [
    {
      id: "enter_worktree",
      needs: { binary: "git" },
      classes: [
        { id: "valid", on: "scripted" },
        { id: "name", on: "scripted" },
        { id: "invalid-arguments", on: "scripted" },
        { id: "failure", on: "scripted" },
        { id: "boundary", on: "scripted" },
        { id: "live", on: "live" },
      ],
    },
    { id: "exit_worktree", needs: { binary: "git" }, classes: [{ id: "valid", on: "scripted" }, { id: "failure", on: "scripted" }, { id: "live", on: "live" }] },
  ],
  /**
   * The rows of one agent's preset for the worktree tools it has.
   * @param {{ tools: string[] }} input
   */
  compile({ tools }) {
    return {
      preset: [
        {
          id: "lw-worktrees",
          name: "cordis:group",
          group: true,
          isolate: { worktrees: true },
          config: [
            { id: "lw-worktree-service", name: "@deepseek-ai/dsh-experimental-worktree" },
            { id: "lw-tool-worktree", name: "@deepseek-ai/dsh-experimental-tool-worktree" },
          ],
        },
      ],
      surface: Object.fromEntries(tools.map((id) => [id, { from: id }])),
    };
  },
};
