// LittleWhale's own folder in the folder agents work in, `.littlewhale/`: its name, and the one way to make it or a
// folder in it. It holds what the engine keeps there (the home and temp of the agents' processes, saved results,
// copies of skills, clones), none of it the project's, so it keeps itself out of git whatever the project's own
// ignore files say. Who may write in it, and what, is decided by the features that use it.
import { lstatSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** The folder's name, at the top of an environment. */
export const OWN_FOLDER = ".littlewhale";

/**
 * The files that keep the folder to itself. Git ignores all it holds, these files included. Ripgrep, which the agents'
 * `grep` runs, takes its rules from `.gitignore` too, so `.ignore`, which it puts first, has it still search there when
 * an agent names a folder in it, as a skill's or a saved result's text tells it to; a search of the project leaves the
 * folder out as it does every hidden one.
 */
export const OWN_FILES = { ".gitignore": "*\n", ".ignore": "!*\n" };

/**
 * Make LittleWhale's folder in an environment, or a folder in it, with those above it. The files that keep it to itself
 * are written where they are missing, never over one that is there, and not through a link: a folder an agent put in
 * its place by a link is not LittleWhale's to mark. A file that cannot be written is left out, and the folder is made.
 * @param {string} environment  the folder the agents work in
 * @param {string} [path]  the folder to make, relative to the environment with `/`: OWN_FOLDER, or one in it
 * @param {{ mode?: number }} [options]  the mode of the folders made; the system's default when left out
 * @returns {string}  its absolute path
 */
export function makeOwnFolder(environment, path = OWN_FOLDER, { mode } = {}) {
  const parts = path.split("/");
  if (parts[0] !== OWN_FOLDER || parts.includes("..")) throw new Error(`${path} is not a folder in ${OWN_FOLDER}; make it another way.`);
  const folder = join(environment, ...parts);
  mkdirSync(folder, { recursive: true, ...(mode === undefined ? {} : { mode }) });
  const own = join(environment, OWN_FOLDER);
  if (!lstatSync(own).isDirectory()) return folder;
  for (const [name, text] of Object.entries(OWN_FILES)) {
    try {
      writeFileSync(join(own, name), text, { flag: "wx" });
    } catch (error) {
      if (error?.code !== "EEXIST") process.stderr.write(`littlewhale: could not write ${join(own, name)}: ${error?.message ?? error}\n`);
    }
  }
  return folder;
}
