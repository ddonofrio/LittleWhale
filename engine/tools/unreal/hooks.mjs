// The editor start-up hook of the Unreal toolsets, as plain functions: the guarded block that makes Unreal Editor
// import a toolset and register it, appended once per toolset to a project's `Content/Python/init_unreal.py`, which
// Epic's PythonScriptPlugin runs at editor start; and the project folder a path the user gives names. It touches no
// file: install.mjs does.
//
// Ported from Unsloth Studio, `studio/backend/integrations/unreal/__init__.py`, commit 2453070, AGPL-3.0. The markers
// are Studio's own words, so a project Studio already set up is not hooked twice.

/**
 * The toolsets, each its module (the Python file `<module>.py` in python/), the marker line its block starts with,
 * and the label its warning uses. Studio's order: level tools first.
 */
export const TOOLSETS = [
  { module: "unsloth_level_tools", marker: "# Unsloth level tools (installed by Unsloth Studio)", label: "level tools" },
  { module: "unsloth_game_tools", marker: "# Unsloth game tools (installed by Unsloth Studio)", label: "game tools" },
];

/**
 * The block that imports one toolset and registers it; guarded, so that with Epic's Unreal MCP plugin off (no
 * `toolset_registry`) the editor logs a warning and the rest of init_unreal.py still runs. Studio's `_hook`.
 * @param {{ module: string, marker: string, label: string }} toolset
 * @returns {string}
 */
export function hookBlock({ module, marker, label }) {
  return `${marker}
try:
    import ${module}
except ImportError as _unsloth_exc:
    import unreal

    unreal.log_warning(f"Unsloth ${label} not loaded (enable the Unreal MCP plugin): {_unsloth_exc}")
else:
    ${module}.register_when_ready()
`;
}

/**
 * An init_unreal.py with every toolset's block it lacks appended; its own contents are kept.
 * @param {string} existing  the file's text, "" when there is none
 * @returns {string}
 */
export function withHooks(existing) {
  let text = existing;
  for (const toolset of TOOLSETS) {
    if (text.includes(toolset.marker)) continue;
    text = (text.trim() ? `${text.replace(/\n+$/, "")}\n\n` : "") + hookBlock(toolset);
  }
  return text;
}

/** Said when the user gives no path. */
export const EMPTY_PATH_TEXT = "Enter the folder that holds your .uproject file.";

/**
 * Said when the folder holds no `.uproject`.
 * @param {string} folder
 * @returns {string}
 */
export const NO_PROJECT_TEXT = (folder) => `No .uproject file in ${folder}. Enter your Unreal project folder.`;

/**
 * The folder a path the user gives names: the path cleaned of the double quotes Windows Explorer's "Copy as path"
 * adds, with `~` for the home folder, and the folder of a `.uproject` file named itself. Whether it holds a project
 * is install.mjs's to check.
 * @param {string} input
 * @param {string} home
 * @returns {string}  the folder, not yet resolved
 */
export function projectFolderOf(input, home) {
  const raw = String(input ?? "").trim().replace(/^"+|"+$/g, "").trim();
  if (!raw) throw new Error(EMPTY_PATH_TEXT);
  const path = raw === "~" ? home : raw.startsWith("~/") || raw.startsWith("~\\") ? `${home}${raw.slice(1)}` : raw;
  if (path.toLowerCase().endsWith(".uproject")) {
    const cut = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
    return cut < 0 ? "." : path.slice(0, cut) || "/";
  }
  return path;
}
