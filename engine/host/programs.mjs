// Whether a program is on the PATH, as the runtime child will look for it: the host's own PATH, which the child
// inherits. Compile asks it for tools that need a program (`needs.binary`), so a tool whose program is missing is
// not offered. It reads the file system and starts nothing.
import { accessSync, constants, statSync } from "node:fs";
import { delimiter, isAbsolute, join } from "node:path";

/**
 * Whether a program can be started by name.
 * @param {string} name  a program name, such as `git`, or an absolute path
 * @param {{ PATH?: string, Path?: string, PATHEXT?: string }} [env]  `process.env` by default
 * @param {string} [platform]  `process.platform` by default
 * @returns {boolean}
 */
export function onPath(name, env = process.env, platform = process.platform) {
  const extensions = platform === "win32" ? ["", ...(env.PATHEXT ?? ".EXE;.CMD;.BAT;.COM").split(";").filter(Boolean)] : [""];
  const folders = isAbsolute(name) ? [""] : (env.PATH ?? env.Path ?? "").split(delimiter).filter(Boolean);
  for (const folder of folders) {
    for (const extension of extensions) {
      const file = folder ? join(folder, name + extension) : name + extension;
      try {
        if (!statSync(file).isFile()) continue;
        if (platform !== "win32") accessSync(file, constants.X_OK);
        return true;
      } catch {
        // Not here; try the next folder.
      }
    }
  }
  return false;
}
