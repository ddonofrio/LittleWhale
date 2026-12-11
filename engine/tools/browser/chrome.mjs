// Which Chrome or Chromium the engine's browser runs: the programs it looks for on each platform, in order, and the
// first one present. The family declares the list as its tools' need (`needs.binary`), so compile offers the tools
// only where one is found; the plugin starts the one compile chose. It starts nothing itself.
import { accessSync, constants, statSync } from "node:fs";
import { delimiter, isAbsolute, join } from "node:path";

/** Programs that are a Chrome or a Chromium, by platform: absolute paths where the platform installs them in a fixed
 *  place, else names looked up on the PATH. */
export const CHROME_PROGRAMS = {
  darwin: [
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
    "/Applications/Google Chrome Canary.app/Contents/MacOS/Google Chrome Canary",
    "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
    "google-chrome",
    "chromium",
  ],
  linux: ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser", "microsoft-edge", "/usr/bin/google-chrome", "/snap/bin/chromium"],
  win32: [
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
    "chrome",
    "msedge",
  ],
};

/**
 * The programs to look for on a platform.
 * @param {string} [platform]  `process.platform` by default
 * @returns {string[]}
 */
export function chromePrograms(platform = process.platform) {
  return CHROME_PROGRAMS[platform] ?? CHROME_PROGRAMS.linux;
}

/**
 * The first program of the list that is present.
 * @param {string[]} programs
 * @param {(name: string) => boolean} present  whether a program can be started (compile's `binaries`)
 * @returns {string | null}
 */
export function firstPresent(programs, present) {
  return programs.find((name) => present(name)) ?? null;
}

/**
 * The file a program's name starts: itself when absolute, else the first match on the PATH.
 * @param {string} name
 * @param {NodeJS.ProcessEnv} [env]
 * @param {string} [platform]
 * @returns {string | null}
 */
export function programFile(name, env = process.env, platform = process.platform) {
  if (isAbsolute(name)) return name;
  const extensions = platform === "win32" ? ["", ...(env.PATHEXT ?? ".EXE;.CMD;.BAT;.COM").split(";").filter(Boolean)] : [""];
  for (const folder of (env.PATH ?? env.Path ?? "").split(delimiter).filter(Boolean)) {
    for (const extension of extensions) {
      const file = join(folder, name + extension);
      try {
        if (!statSync(file).isFile()) continue;
        if (platform !== "win32") accessSync(file, constants.X_OK);
        return file;
      } catch {
        // Not here; try the next folder.
      }
    }
  }
  return null;
}
