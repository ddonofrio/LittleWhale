// The jobs family: `job_output`, `job_list`, and `job_kill`, on DeepSeek Harness's own `tool-jobs` plugin, mounted in
// the agent's preset. The job registry it controls is the platform's `jobs` row (`dsh-jobs-local`); the jobs come
// from the tools that start them in the background: `bash` (the shell family), `terminal_send` (terminals), and
// `workflow` (the workflow family). Those families switch their background modes on only when the agent has
// these tools, through `hasJobTools`.

/** The tools `tool-jobs` registers, by library id. */
export const JOB_TOOLS = ["job_output", "job_list", "job_kill"];

/**
 * Whether an agent can follow background jobs: it has at least one of the job tools. Without them a background
 * job could never be read or stopped, so the families that start jobs keep to the foreground.
 * @param {{ tools: string[] }} agent
 * @returns {boolean}
 */
export function hasJobTools(agent) {
  return JOB_TOOLS.some((id) => agent.tools.includes(id));
}

/** The row of an agent's preset that mounts the job tools, with DeepSeek Harness's defaults. */
export const JOBS_ROW = { id: "tool-jobs", name: "@deepseek-ai/dsh-tool-jobs" };

export default {
  id: "jobs",
  title: "Background jobs",
  tools: [
    {
      id: "job_output", readOnly: true,
      classes: [
        { id: "valid", on: "scripted" },
        { id: "wait", on: "scripted" },
        { id: "invalid-arguments", on: "scripted" },
        { id: "failure", on: "scripted" },
        { id: "limits", on: "scripted" },
        { id: "live", on: "live" },
      ],
    },
    { id: "job_list", readOnly: true, classes: [{ id: "valid", on: "scripted" }, { id: "live", on: "live" }] },
    { id: "job_kill", classes: [{ id: "valid", on: "scripted" }, { id: "failure", on: "scripted" }, { id: "live", on: "live" }] },
  ],
  /**
   * The row of one agent's preset for the job tools it has. The background-jobs feature's `jobCompletionWakes`,
   * when it is set, chooses whether a settled job wakes its idle owner; otherwise DeepSeek Harness's default holds.
   * @param {{ tools: string[], options?: Record<string, any> }} input
   */
  compile({ tools, options = {} }) {
    const wakes = options["background-jobs"]?.jobCompletionWakes;
    const row = typeof wakes === "boolean" ? { ...JOBS_ROW, config: { completionDelivery: wakes ? "wakeup" : "quiet" } } : JOBS_ROW;
    return { preset: [row], surface: Object.fromEntries(tools.map((id) => [id, { from: id }])) };
  },
};
