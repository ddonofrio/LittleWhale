// Runs the formatters of a changed file, one after another, as Kilo Code's format service does
// (packages/opencode/src/format/index.ts, MIT, commit 7c44bcc): each command with `$FILE` replaced, in the
// environment's folder, its output ignored, a failure reported and the next one run. It also gives the checks the
// built-in formatters are detected with. Which formatters apply is rules.mjs's `formattersFor`.
import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { onPath } from "../../host/programs.mjs";
import { expandCommand } from "./rules.mjs";

/**
 * Longest a formatter may run, in milliseconds. Kilo Code sets none; a formatter that hangs would hold the tool call
 * forever, so it is stopped and the file left as it is.
 */
export const FORMAT_TIMEOUT_MS = 60_000;

/**
 * Run one command; resolve with its exit code, or with the reason it did not run.
 * @param {string[]} argv
 * @param {{ cwd: string, env: Record<string, string> }} options
 * @returns {Promise<{ code: number | null, error?: string }>}
 */
export function runCommand(argv, { cwd, env }) {
  return new Promise((done) => {
    let child;
    try {
      child = spawn(argv[0], argv.slice(1), { cwd, env, stdio: "ignore" });
    } catch (error) {
      done({ code: null, error: String(error?.message ?? error) });
      return;
    }
    const timer = setTimeout(() => child.kill("SIGKILL"), FORMAT_TIMEOUT_MS);
    child.once("error", (error) => {
      clearTimeout(timer);
      done({ code: null, error: String(error?.message ?? error) });
    });
    child.once("exit", (code, signal) => {
      clearTimeout(timer);
      done(signal ? { code: null, error: `stopped by ${signal}` } : { code });
    });
  });
}

/**
 * Run each formatter on the file in turn.
 * @param {{ name: string, command: string[], env: Record<string, string> }[]} formatters
 * @param {string} file  absolute
 * @param {{ cwd: string, env: Record<string, string>, warn: (message: string) => void }} options
 * @returns {Promise<boolean>}  whether any ran
 */
export async function formatFile(formatters, file, { cwd, env, warn }) {
  for (const formatter of formatters) {
    const outcome = await runCommand(expandCommand(formatter.command, file), { cwd, env: { ...env, ...formatter.env } });
    if (outcome.error) warn(`the formatter ${formatter.name} could not format ${file}: ${outcome.error}`);
    else if (outcome.code !== 0) warn(`the formatter ${formatter.name} failed on ${file} with exit code ${outcome.code}`);
  }
  return formatters.length > 0;
}

/**
 * The checks the built-in formatters are detected with, for one file: programs on the PATH, files found from the
 * file's folder up to the environment's, and programs in node_modules/.bin on the way.
 * @param {string} file  absolute
 * @param {string} root  the environment's folder
 */
export function detectionChecks(file, root) {
  const folders = [];
  for (let folder = dirname(file); ; folder = dirname(folder)) {
    folders.push(folder);
    if (folder === root || relative(root, folder).startsWith("..") || dirname(folder) === folder) break;
  }
  const findUp = (names) => {
    for (const folder of folders) {
      for (const name of names) if (existsSync(join(folder, name))) return join(folder, name);
    }
    return null;
  };
  return {
    which: (name) => (onPath(name) ? name : null),
    findUp,
    readText: (path) => readFileSync(path, "utf8"),
    bin: (name) => {
      for (const folder of folders) {
        const candidate = resolve(folder, "node_modules", ".bin", name);
        if (existsSync(candidate)) return candidate;
      }
      return null;
    },
  };
}
