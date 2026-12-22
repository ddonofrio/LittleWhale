// The files family: reading, writing, editing, and searching the files of the environment, on DeepSeek Harness's
// own `tool-fs` and `tool-fs-search` plugins, mounted in the agent's preset as web/runtime/dsh-patch.mjs mounts
// them. The plugins register each tool under its library id, so the surface maps each id to itself. Where an
// agent may read and write is the sandbox's (compile/baseline.mjs) and the environment feature's. A root plugin
// (plugin.mjs) keeps a glob listing to the project's files, leaving out the `.littlewhale` folder, and answers a grep
// call that had no file to search, shows the text around the matches of a very long line, and says of a line `read`
// cut how long it is.
import { presetIdOf } from "../../features/provider-connections/agent-models.mjs";

/** The root plugin's file URL: it keeps a glob listing out of `.littlewhale`, answers a grep call that had no file to search, and explains a very long line. */
export const PLUGIN = new URL("./plugin.mjs", import.meta.url).href;

/** The tools `tool-fs` registers, by library id, with the config switch that turns each on. */
export const FS_TOOLS = { read: "read", read_image: "readImage", write: "write", edit: "edit", apply_patch: "applyPatch" };

/** The tools `tool-fs-search` registers. */
export const SEARCH_TOOLS = ["glob", "grep"];

export default {
  id: "files",
  title: "Files",
  tools: [
    // long-line: of a line longer than the tool returns, its beginning, how long it is, and the way on (long-lines.mjs).
    { id: "read", paths: ["file_path"], readOnly: true, classes: [{ id: "valid", on: "scripted" }, { id: "long-line", on: "scripted" }, { id: "boundary", on: "scripted" }, { id: "failure", on: "scripted" }] },
    { id: "read_image", paths: ["file_path"], readOnly: true, classes: [{ id: "valid", on: "scripted" }, { id: "failure", on: "scripted" }] },
    { id: "write", paths: ["file_path"], classes: [{ id: "valid", on: "scripted" }, { id: "boundary", on: "scripted" }, { id: "live", on: "live" }] },
    { id: "edit", paths: ["file_path"], classes: [{ id: "valid", on: "scripted" }] },
    { id: "apply_patch", paths: [{ arg: "input", as: "patch" }], classes: [{ id: "valid", on: "scripted" }] },
    // empty: a pattern no file matches answers that no file was found, not an error. engine-folder: the listing is
    // the one the call would give if the folder's `.littlewhale` folders were not there (listing.mjs).
    { id: "glob", paths: ["path", { arg: "pattern", as: "glob" }], readOnly: true, classes: [{ id: "valid", on: "scripted" }, { id: "empty", on: "scripted" }, { id: "engine-folder", on: "scripted" }] },
    // empty: no match, or no file to search (a filter no file matches, an empty folder), answers as a result that
    // says which; failure: a pattern ripgrep cannot compile or a path that does not exist stays an error with its reason.
    // long-line: of a line longer than the tool shows, the text around its matches, not its start (long-lines.mjs).
    { id: "grep", paths: ["path"], readOnly: true, classes: [{ id: "valid", on: "scripted" }, { id: "long-line", on: "scripted" }, { id: "empty", on: "scripted" }, { id: "failure", on: "scripted" }] },
  ],
  /**
   * The rows of one agent's preset for the file tools it has.
   * @param {{ definition: import("../../definition/types.mjs").Definition, tools: string[] }} input
   */
  compile({ definition, tools }) {
    const preset = [];
    const fs = Object.fromEntries(Object.entries(FS_TOOLS).map(([id, key]) => [key, tools.includes(id)]));
    if (Object.values(fs).some(Boolean)) preset.push({ id: "tool-fs", name: "@deepseek-ai/dsh-tool-fs", config: fs });
    if (SEARCH_TOOLS.some((id) => tools.includes(id))) preset.push({ id: "tool-fs-search", name: "@deepseek-ai/dsh-tool-fs-search", config: { sampleOverCapGlobResults: false } });
    // A glob listing leaves out the `.littlewhale` folder, and a grep call with no file to search answers so, instead
    // of ripgrep's error; a very long line is explained (plugin.mjs). The row is the same for every agent, so it names
    // the agents that have grep: only they are told of it.
    const withGrep = definition.agents.filter((agent) => agent.tools.includes("grep")).map((agent) => presetIdOf(agent.id));
    const root = ["read", ...SEARCH_TOOLS].some((id) => tools.includes(id)) ? [{ id: "littlewhale-files", name: PLUGIN, config: { withGrep } }] : undefined;
    return { preset, surface: Object.fromEntries(tools.map((id) => [id, { from: id }])), ...(root ? { root } : {}) };
  },
};
