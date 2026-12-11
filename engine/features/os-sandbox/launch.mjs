// The argv a confined launch spawns, as a plain function: `env` sets the launch's environment (process-environment),
// the backend's runner confines it (profile.mjs), and a bash prelude sets its resource limits and file mode mask
// before it runs the command it was given. Each part is left out when nothing asks for it.

/** The program that sets a launch's environment, on every POSIX host. */
export const ENV_PROGRAM = "/usr/bin/env";

/** The shell that runs the limits prelude. */
export const PRELUDE_SHELL = "/bin/bash";

/** argv[0] of the prelude shell, as `ps` shows it. */
export const PRELUDE_NAME = "littlewhale-launch";

/**
 * The argv of one launch.
 * @param {object} input
 * @param {readonly string[]} input.argv  what the caller would spawn, such as `["bash", "-c", "ls"]`
 * @param {{ clear: boolean, set: Record<string, string>, unset: string[] } | null} input.env
 * @param {string | null} input.prelude  bash text ending in `exec "$@"`
 * @param {{ program: string, args: string[] } | null} input.runner  the backend's runner and its profile arguments
 * @returns {string[]}
 */
export function launchArgv({ argv, env, prelude, runner }) {
  const out = [];
  if (env && (env.clear || env.unset.length || Object.keys(env.set).length)) {
    out.push(ENV_PROGRAM);
    if (env.clear) out.push("-i");
    for (const name of env.unset) out.push("-u", name);
    for (const [name, value] of Object.entries(env.set)) out.push(`${name}=${value}`);
  }
  if (runner) out.push(runner.program, ...runner.args);
  if (prelude) out.push(PRELUDE_SHELL, "-c", prelude, PRELUDE_NAME);
  return [...out, ...argv];
}
