// The argv a confined launch spawns, as a plain function: `env` sets the launch's environment (process-environment),
// the backend's runner confines it (profile.mjs), and a bash prelude sets its resource limits and file mode mask
// before it runs the command it was given; before the runner, the launch leaves its mark (servers.mjs). Each part is left out when nothing asks for it.

/** The program that sets a launch's environment, on every POSIX host. */
export const ENV_PROGRAM = "/usr/bin/env";

/** The shell that runs the limits prelude. */
export const PRELUDE_SHELL = "/bin/bash";

/** argv[0] of the prelude shell, as `ps` shows it. */
export const PRELUDE_NAME = "littlewhale-launch";

/** The shell that leaves a launch's mark. */
export const MARK_SHELL = "/bin/sh";

/**
 * Leaves the launch's process number as an empty file of the folder of marks (servers.mjs), then becomes the command
 * it was given, under the same number. It runs before the runner, so what it writes is out of the sandbox's reach.
 */
export const MARK = '{ true > "$0/$$"; } 2>/dev/null; exec "$@"';

/**
 * The argv of one launch.
 * @param {object} input
 * @param {readonly string[]} input.argv  what the caller would spawn, such as `["bash", "-c", "ls"]`
 * @param {{ clear: boolean, set: Record<string, string>, unset: string[] } | null} input.env
 * @param {string | null} input.prelude  bash text ending in `exec "$@"`
 * @param {{ program: string, args: string[] } | null} input.runner  the backend's runner and its profile arguments
 * @param {string | null} [input.mark]  the folder of marks; only a launch with a runner leaves one
 * @returns {string[]}
 */
export function launchArgv({ argv, env, prelude, runner, mark = null }) {
  const out = [];
  if (env && (env.clear || env.unset.length || Object.keys(env.set).length)) {
    out.push(ENV_PROGRAM);
    if (env.clear) out.push("-i");
    for (const name of env.unset) out.push("-u", name);
    for (const [name, value] of Object.entries(env.set)) out.push(`${name}=${value}`);
  }
  if (runner && mark) out.push(MARK_SHELL, "-c", MARK, mark);
  if (runner) out.push(runner.program, ...runner.args);
  if (prelude) out.push(PRELUDE_SHELL, "-c", prelude, PRELUDE_NAME);
  return [...out, ...argv];
}
