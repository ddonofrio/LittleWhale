// The installer of the Unreal toolsets: copies the two Python files (python/) into an Unreal project's
// `Content/Python` and hooks each into its `init_unreal.py` once (hooks.mjs), so Unreal Editor loads them at its next
// start. Safe to run again: the files are written anew and a hook already there is not added twice. Run it with the
// project's folder or its `.uproject` file:
//
//   node engine/tools/unreal/install.mjs ~/Unreal/MyGame
//
// It does not start Unreal Editor or enable its MCP plugin. Ported from Unsloth Studio's `install`
// (`studio/backend/integrations/unreal/__init__.py`, commit 2453070, AGPL-3.0).
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { NO_PROJECT_TEXT, projectFolderOf, TOOLSETS, withHooks } from "./hooks.mjs";

/** The folder holding the toolsets' Python files, copied unchanged from Unsloth Studio. */
export const PYTHON_DIR = fileURLToPath(new URL("./python/", import.meta.url));

/**
 * The project folder a path names, resolved, when it holds a `.uproject` file.
 * @param {string} input
 * @param {{ home?: string }} [options]
 * @returns {string}
 */
export function projectRoot(input, { home = homedir() } = {}) {
  const folder = resolve(projectFolderOf(input, home));
  const isDir = existsSync(folder) && statSync(folder).isDirectory();
  if (!isDir || !readdirSync(folder).some((name) => name.toLowerCase().endsWith(".uproject"))) throw new Error(NO_PROJECT_TEXT(folder));
  return folder;
}

/**
 * Install the toolsets into a project.
 * @param {string} input  the project's folder or its `.uproject` file
 * @param {{ home?: string, source?: string }} [options]  `source`: the folder of the Python files
 * @returns {{ files: string[], restartRequired: true }}  the files written: each toolset's, then init_unreal.py
 */
export function installUnrealTools(input, { home = homedir(), source = PYTHON_DIR } = {}) {
  const python = join(projectRoot(input, { home }), "Content", "Python");
  mkdirSync(python, { recursive: true });
  const files = [];
  for (const { module } of TOOLSETS) {
    const target = join(python, `${module}.py`);
    writeFileSync(target, readFileSync(join(source, `${module}.py`)));
    files.push(target);
  }
  const hook = join(python, "init_unreal.py");
  const existing = existsSync(hook) ? readFileSync(hook, "utf8") : "";
  const text = withHooks(existing);
  if (text !== existing) writeFileSync(hook, text, "utf8");
  return { files: [...files, hook], restartRequired: true };
}

/** Said after an install, with the files written. */
export const INSTALLED_TEXT = (files) => `Installed the Unreal toolsets:\n${files.map((file) => `  ${file}`).join("\n")}\nRestart Unreal Editor, with its Unreal MCP plugin enabled, to load them.`;

/** Said when the command is run without a project. */
export const USAGE_TEXT = "Usage: node engine/tools/unreal/install.mjs <Unreal project folder or .uproject file>";

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (!process.argv[2]) {
    process.stderr.write(`${USAGE_TEXT}\n`);
    process.exit(2);
  }
  try {
    process.stdout.write(`${INSTALLED_TEXT(installUnrealTools(process.argv.slice(2).join(" ")).files)}\n`);
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exit(1);
  }
}
