// The jobs family: `job_output`, `job_list`, and `job_kill`, on DeepSeek Harness's own `tool-jobs` plugin, mounted in
// the agent's preset. The job registry it controls is the platform's `jobs` row (`dsh-jobs-local`); the jobs come
// from the tools that start them in the background: `bash` (the shell family), `terminal_send` (terminals), and
// `workflow` (the workflow family). Those families switch their background modes on only when the agent has
// these tools, through `hasJobTools`. The long-commands feature gives `job_output` and `job_kill` to every agent with
// a shell that lacks them.
import { longCommandsOn } from "../../features/long-commands/rules.mjs";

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

/** The longest wait of `job_output` in DeepSeek Harness, in milliseconds. */
const LONGEST_WAIT_MS = 600_000;

/** The row of an agent's preset that mounts the job tools, with DeepSeek Harness's defaults. */
export const JOBS_ROW = { id: "tool-jobs", name: "@deepseek-ai/dsh-tool-jobs" };

/**
 * The row that mounts the job tools under a harness's options: whether a settled job wakes its idle owner is the
 * background-jobs feature's `jobCompletionWakes`, and how long one wait may last the long-commands feature's; without
 * them DeepSeek Harness's defaults hold.
 * @param {Record<string, any>} [options]  every feature's options
 * @returns {object}
 */
export function jobsRow(options = {}) {
  const wakes = options["background-jobs"]?.jobCompletionWakes;
  const config = {
    ...(typeof wakes === "boolean" ? { completionDelivery: wakes ? "wakeup" : "quiet" } : {}),
    ...(longCommandsOn(options) ? { maxWaitTimeoutMs: Math.max(LONGEST_WAIT_MS, options["long-commands"].longestCommandWaitSeconds * 1000) } : {}),
  };
  return Object.keys(config).length ? { ...JOBS_ROW, config } : JOBS_ROW;
}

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
   * The row of one agent's preset for the job tools it has.
   * @param {{ tools: string[], options?: Record<string, any> }} input
   */
  compile({ tools, options = {} }) {
    return { preset: [jobsRow(options)], surface: Object.fromEntries(tools.map((id) => [id, { from: id }])) };
  },
};
