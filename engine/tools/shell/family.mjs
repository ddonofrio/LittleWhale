// The shell family: `bash` on POSIX and `pwsh` on Windows, on DeepSeek Harness's own `tool-bash` and `tool-pwsh`
// plugins, mounted in the agent's preset. The platform runs each command: the sandboxed executor (`bash-sandbox`,
// `pwsh-sandbox`) with the environment as its working directory and its workspace (compile/baseline.mjs), and
// `shell-env`. Background commands need the job tools to be read and stopped, so they are offered only to an agent
// that has them (the jobs family), or is given them by the long-commands feature; otherwise every command runs in the
// foreground and is killed at its time-out.
import { longCommandsOn } from "../../features/long-commands/rules.mjs";
import { hasJobTools } from "../jobs/family.mjs";

/** Each shell tool: its plugin, and the platform it runs on. */
export const SHELLS = {
  bash: { row: "tool-bash", name: "@deepseek-ai/dsh-tool-bash", platform: "posix" },
  pwsh: { row: "tool-pwsh", name: "@deepseek-ai/dsh-tool-pwsh", platform: "win32" },
};

/**
 * The configuration of a shell tool for one agent: background runs and the hand-over of a command that outlives its
 * time-out only when the agent can follow jobs.
 * @param {{ tools: string[] }} agent
 * @param {Record<string, any>} [options]  every feature's options
 * @returns {{ enableRunInBackground: boolean, promoteOnTimeout: boolean }}
 */
export function shellConfig(agent, options) {
  const jobs = hasJobTools(agent) || longCommandsOn(options);
  return { enableRunInBackground: jobs, promoteOnTimeout: jobs };
}

export default {
  id: "shell",
  title: "Shell",
  tools: [
    {
      id: "bash", paths: ["workdir"], commands: ["command"],
      needs: { platform: "posix" },
      classes: [
        { id: "valid", on: "scripted" },
        { id: "workdir", on: "scripted" },
        { id: "background", on: "scripted" },
        { id: "invalid-arguments", on: "scripted" },
        { id: "failure", on: "scripted" },
        { id: "boundary", on: "scripted" },
        { id: "limits", on: "scripted" },
        { id: "live", on: "live" },
      ],
    },
    {
      id: "pwsh", paths: ["workdir"], commands: ["command"],
      needs: { platform: "win32" },
      classes: [
        { id: "unavailable", on: "scripted" },
        { id: "valid", on: "manual" },
        { id: "live", on: "manual" },
      ],
    },
  ],
  /**
   * The rows of one agent's preset for the shell tools it has and the node can run.
   * @param {{ agent: { tools: string[] }, tools: string[], options?: Record<string, any> }} input
   */
  compile({ agent, tools, options }) {
    const config = shellConfig(agent, options);
    return {
      preset: tools.map((id) => ({ id: SHELLS[id].row, name: SHELLS[id].name, config })),
      surface: Object.fromEntries(tools.map((id) => [id, { from: id }])),
    };
  },
};
