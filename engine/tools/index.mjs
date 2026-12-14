// The tool families the engine can run. A family is a set of tools that share an implementation: a folder here
// with a `family.mjs` that declares it (see engine/DEVELOPMENT.md, "Adding a tool family"). A tool of the library
// that no family lists cannot be given to an agent.
//
// `FAMILY_IDS` is the only list to edit: a family is added by listing its id. An id whose folder does not exist yet
// is skipped, so ids may be listed before their modules are written; a folder whose `family.mjs` fails to load, or
// declares another id, stops the engine with an error naming it.
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** The tool families, by folder name. */
export const FAMILY_IDS = [
  "files", "shell", "jobs", "terminals", "code", "notebooks", "web", "browser", "computer", "agents", "team", "workflow", "research", "planning",
  "goals", "ask-user", "memory", "schedule", "lsp", "knowledge", "sessions", "repos", "mcp", "media", "render", "office", "skills", "context",
  "worktrees", "unreal", "pull-requests",
];

/**
 * Load the declaration of every listed family whose folder exists.
 * @param {string[]} ids
 * @param {string | URL} [base]  the folder holding one folder per id; this one by default
 * @returns {Promise<import("../definition/types.mjs").ToolFamily[]>}
 */
export async function loadFamilies(ids, base = new URL("./", import.meta.url)) {
  const loaded = [];
  for (const id of ids) {
    const folder = new URL(`./${id}/`, base);
    if (!existsSync(fileURLToPath(folder))) continue;
    const file = new URL("family.mjs", folder);
    let module;
    try {
      module = await import(file.href);
    } catch (error) {
      throw new Error(`The tool family "${id}" could not be loaded from ${fileURLToPath(file)}: ${error?.message ?? error}`, { cause: error });
    }
    const family = module.default;
    if (!family || family.id !== id) {
      throw new Error(`The tool family in ${fileURLToPath(file)} declares the id ${JSON.stringify(family?.id)}; its folder says "${id}". Make them the same.`);
    }
    loaded.push(family);
  }
  return loaded;
}

/** @type {import("../definition/types.mjs").ToolFamily[]} */
export const families = await loadFamilies(FAMILY_IDS);
