// The definitions that come with LittleWhale: the agents, swarms, harnesses, and workflows under the repository's
// agents/littlewhale, swarms/littlewhale, harnesses/littlewhale, and workflows/littlewhale folders, one JSON file
// each, with fixed ids.
// The server lists them before the user's own, marked `builtin`, and refuses to change or delete them. See the
// README.md of each folder.
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

/** LittleWhale's source folder: the repository this server runs from. */
export const SOURCE_ROOT = fileURLToPath(new URL("../", import.meta.url));

const UUID = /^[a-f0-9-]{36}$/;

/** The ids of the Workflow Wizard's predefined agent, swarm, harness, and workflow, and its workflow's nodes. */
export const WIZARD = {
  agentId: "1e0a0000-0000-4000-8000-000000000001",
  swarmId: "1e0a0000-0000-4000-8000-000000000002",
  harnessId: "1e0a0000-0000-4000-8000-000000000003",
  workflowId: "1e0a0000-0000-4000-8000-000000000004",
  userNode: "user",
  wizardNode: "wizard",
};

/**
 * The predefined items of a kind ("agents", "swarms", "harnesses", "workflows"), as stored, in file-name order. Files that are
 * not JSON objects with an id are left out.
 */
export async function readBuiltins(kind, root = SOURCE_ROOT) {
  const folder = join(root, kind, "littlewhale");
  let names = [];
  try {
    names = (await readdir(folder)).filter((name) => name.endsWith(".json")).sort();
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  const items = [];
  for (const name of names) {
    try {
      const value = JSON.parse(await readFile(join(folder, name), "utf8"));
      if (value && typeof value === "object" && !Array.isArray(value) && UUID.test(value.id)) items.push(value);
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
    }
  }
  return items;
}
