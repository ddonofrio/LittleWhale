// Who the commits of LittleWhale's work belong to: the person who asked is the author, and LittleWhale the committer.
// `personOf` reads the person's name and email as git would choose them, on the server, outside any sandbox;
// `identityEnv` makes the variables that give a git command an identity; and `runIdentity` puts the two together for
// a run whose folder is a git checkout. A board's git work (board-workspaces.mjs) and the runs (runs-api.mjs) both
// take them from here. Nothing else of the person's git configuration is read, and none of it is written.

/** LittleWhale's identity: the committer of its agents' work, and the author of what nobody else asked for. */
export const LITTLEWHALE = { name: "LittleWhale", email: "agent@littlewhale.invalid" };

/** The longest a question to git about a run's folder may take, in milliseconds: it only reads configuration. */
const READ_TIMEOUT = 10_000;

/**
 * The variables that make git author a commit as one identity and commit it as another.
 * @param {{ name: string, email: string }} author
 * @param {{ name: string, email: string }} [committer]
 * @returns {Record<string, string>}
 */
export const identityEnv = (author, committer = LITTLEWHALE) => ({ GIT_AUTHOR_NAME: author.name, GIT_AUTHOR_EMAIL: author.email, GIT_COMMITTER_NAME: committer.name, GIT_COMMITTER_EMAIL: committer.email });

/**
 * The variables of a checkout whose person has no git identity: LittleWhale commits, and git refuses a commit with no
 * author, in its own words, where it would otherwise make one up from the system's user and host names.
 */
export const NO_AUTHOR_ENV = { GIT_COMMITTER_NAME: LITTLEWHALE.name, GIT_COMMITTER_EMAIL: LITTLEWHALE.email, GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "user.useConfigOnly", GIT_CONFIG_VALUE_0: "true" };

/** Told to the user when a harness opens in a git checkout and the person has no git identity. */
export const NO_IDENTITY_NOTE = "This run works in a git repository, and git does not know who you are, so its agents cannot commit there. Set your name and email in a terminal, with `git config --global user.name \"Your Name\"` and `git config --global user.email you@your-address`, then restart the run.";

/** The process's environment without git's own variables, which could point git at another repository. */
export const withoutGit = () => Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_")));

/** What git reads the person's configuration with: the server's environment, and where it says that configuration is. */
const readingEnv = () => {
  const env = { ...withoutGit(), GIT_TERMINAL_PROMPT: "0", LC_ALL: "C" };
  for (const name of ["GIT_CONFIG_GLOBAL", "GIT_CONFIG_NOSYSTEM"]) if (process.env[name] !== undefined) env[name] = process.env[name];
  return env;
};

/**
 * The person's identity as git takes it in a folder: the server's own GIT_AUTHOR_NAME and GIT_AUTHOR_EMAIL, else
 * `user.name` and `user.email`, the repository's before the person's global ones. Null when either is missing.
 * @param {string} folder
 * @param {{ run: typeof import("./board-workspaces.mjs").runGit, timeout: number }} git
 * @returns {Promise<{ name: string, email: string } | null>}
 */
export async function personOf(folder, { run, timeout }) {
  if (process.env.GIT_AUTHOR_NAME && process.env.GIT_AUTHOR_EMAIL) return { name: process.env.GIT_AUTHOR_NAME, email: process.env.GIT_AUTHOR_EMAIL };
  const env = readingEnv();
  const read = async (key) => (await run(["config", "--get", key], { cwd: folder, env, timeout })).stdout?.trim() || null;
  const [name, email] = [await read("user.name"), await read("user.email")];
  return name && email ? { name, email } : null;
}

/**
 * What the commands of a run's agents need to commit in its folder: nothing when it is not in a git checkout; else the
 * person as author and LittleWhale as committer; or, when the person has no identity, what makes git refuse, and a
 * note that says what to set.
 * @param {string} folder
 * @param {{ run: typeof import("./board-workspaces.mjs").runGit, timeout?: number }} git
 * @returns {Promise<{ env: Record<string, string>, note: string | null }>}
 */
export async function runIdentity(folder, { run, timeout = READ_TIMEOUT }) {
  const inside = await run(["rev-parse", "--is-inside-work-tree"], { cwd: folder, env: readingEnv(), timeout });
  if (inside.code !== 0 || inside.stdout.trim() !== "true") return { env: {}, note: null };
  const person = await personOf(folder, { run, timeout });
  return person ? { env: identityEnv(person), note: null } : { env: NO_AUTHOR_ENV, note: NO_IDENTITY_NOTE };
}
