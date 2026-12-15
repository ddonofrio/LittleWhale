// The files family: reading, writing, editing, and searching the files of the environment, on DeepSeek Harness's
// own `tool-fs` and `tool-fs-search` plugins, mounted in the agent's preset as web/runtime/dsh-patch.mjs mounts
// them. The plugins register each tool under its library id, so the surface maps each id to itself. Where an
// agent may read and write is the sandbox's (compile/baseline.mjs) and the environment feature's. A root plugin
// (plugin.mjs) answers a grep call that had no file to search.

/** The root plugin's file URL: it answers a grep call that had no file to search. */
export const PLUGIN = new URL("./plugin.mjs", import.meta.url).href;

/** The tools `tool-fs` registers, by library id, with the config switch that turns each on. */
export const FS_TOOLS = { read: "read", read_image: "readImage", write: "write", edit: "edit", apply_patch: "applyPatch" };

/** The tools `tool-fs-search` registers. */
export const SEARCH_TOOLS = ["glob", "grep"];

export default {
  id: "files",
  title: "Files",
  tools: [
    { id: "read", paths: ["file_path"], readOnly: true, classes: [{ id: "valid", on: "scripted" }, { id: "boundary", on: "scripted" }, { id: "failure", on: "scripted" }] },
    { id: "read_image", paths: ["file_path"], readOnly: true, classes: [{ id: "valid", on: "scripted" }, { id: "failure", on: "scripted" }] },
    { id: "write", paths: ["file_path"], classes: [{ id: "valid", on: "scripted" }, { id: "boundary", on: "scripted" }, { id: "live", on: "live" }] },
    { id: "edit", paths: ["file_path"], classes: [{ id: "valid", on: "scripted" }] },
    { id: "apply_patch", paths: [{ arg: "input", as: "patch" }], classes: [{ id: "valid", on: "scripted" }] },
    // empty: a pattern no file matches answers that no file was found, not an error.
    { id: "glob", paths: ["path", { arg: "pattern", as: "glob" }], readOnly: true, classes: [{ id: "valid", on: "scripted" }, { id: "empty", on: "scripted" }] },
    // empty: no match, or no file to search (a filter no file matches, an empty folder), answers as a result that
    // says which; failure: a pattern ripgrep cannot compile or a path that does not exist stays an error with its reason.
    { id: "grep", paths: ["path"], readOnly: true, classes: [{ id: "valid", on: "scripted" }, { id: "empty", on: "scripted" }, { id: "failure", on: "scripted" }] },
  ],
  /**
   * The rows of one agent's preset for the file tools it has.
   * @param {{ tools: string[] }} input
   */
  compile({ tools }) {
    const preset = [];
    const fs = Object.fromEntries(Object.entries(FS_TOOLS).map(([id, key]) => [key, tools.includes(id)]));
    if (Object.values(fs).some(Boolean)) preset.push({ id: "tool-fs", name: "@deepseek-ai/dsh-tool-fs", config: fs });
    if (SEARCH_TOOLS.some((id) => tools.includes(id))) preset.push({ id: "tool-fs-search", name: "@deepseek-ai/dsh-tool-fs-search", config: { sampleOverCapGlobResults: false } });
    // A grep call with no file to search answers so, instead of ripgrep's error (plugin.mjs).
    const root = tools.includes("grep") ? [{ id: "littlewhale-files", name: PLUGIN }] : undefined;
    return { preset, surface: Object.fromEntries(tools.map((id) => [id, { from: id }])), ...(root ? { root } : {}) };
  },
};
