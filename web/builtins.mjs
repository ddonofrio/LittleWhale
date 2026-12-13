// The definitions that come with LittleWhale: the agents, swarms, harnesses, and workflows under the repository's
// agents/, swarms/, harnesses/, and workflows/ folders, one JSON file each, with fixed ids. Each folder holds
// LittleWhale's own under littlewhale/, grouped in subfolders such as littlewhale/little-coder/, and other projects'
// under vendor/<project>/, kept as those projects define them by default.
// The server lists them before the user's own, marked `builtin` and with the folder they show in, and refuses to
// change or delete them. See the README.md of each folder.
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { folderLabel } from "./library.mjs";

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

/** The predefined Self-Improvement items (agents|swarms|harnesses|workflows/littlewhale/self-improvement). */
export const SELF_IMPROVEMENT = {
  workflowId: "1e0a0180-0000-4000-8000-000000000001",
  harnessId: "1e0a0170-0000-4000-8000-000000000001",
  swarmId: "1e0a0160-0000-4000-8000-000000000001",
  agentIds: [
    "1e0a0150-0000-4000-8000-000000000001", // Improvement Coordinator
    "1e0a0151-0000-4000-8000-000000000002", // Idea Scout
    "1e0a0152-0000-4000-8000-000000000003", // PR Checker
    "1e0a0153-0000-4000-8000-000000000004", // Idea Judge
    "1e0a0154-0000-4000-8000-000000000005", // TDD Coder
    "1e0a0155-0000-4000-8000-000000000006", // QA Tester
  ],
  node: "improver", // the workflow's one harness node; it starts the run and has an arrow to itself
};

/**
 * The predefined items of a kind ("agents", "swarms", "harnesses", "workflows"), as stored, each with `folder`: the
 * labels of the folders it shows in. LittleWhale's own come first: those directly in littlewhale/ (`["LittleWhale"]`),
 * then each of its subfolders in folder order (`["LittleWhale", "Little Coder"]`); then each project's under vendor/
 * in folder order (`["Vendor", "Kilo"]`). Within a folder, in file-name order. Files that are not JSON objects with
 * an id are left out.
 */
export async function readBuiltins(kind, root = SOURCE_ROOT) {
  const own = join(root, kind, "littlewhale");
  const items = await readFolder(own, ["LittleWhale"]);
  for (const group of await names(own, (dirent) => dirent.isDirectory())) {
    items.push(...(await readFolder(join(own, group), ["LittleWhale", folderLabel(group)])));
  }
  for (const project of await names(join(root, kind, "vendor"), (dirent) => dirent.isDirectory())) {
    items.push(...(await readFolder(join(root, kind, "vendor", project), ["Vendor", folderLabel(project)])));
  }
  return items;
}

/** The items of one folder, in file-name order, each with the given folder labels. */
async function readFolder(folder, labels) {
  const items = [];
  for (const name of await names(folder, (dirent) => dirent.isFile() && dirent.name.endsWith(".json"))) {
    try {
      const value = JSON.parse(await readFile(join(folder, name), "utf8"));
      if (value && typeof value === "object" && !Array.isArray(value) && UUID.test(value.id)) items.push({ ...value, folder: labels });
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
    }
  }
  return items;
}

/** The names of a folder's entries that pass `keep`, sorted; none when the folder does not exist. */
async function names(folder, keep) {
  try {
    return (await readdir(folder, { withFileTypes: true })).filter(keep).map((dirent) => dirent.name).sort();
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    return [];
  }
}
