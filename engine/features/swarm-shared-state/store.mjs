// The swarms' episodic memory files: one JSON file per swarm in a folder the engine keeps across runs, read whole
// and written whole (a temporary file renamed over it), so a reader never sees half a file. Changes made through
// one store run one at a time per file; two processes writing the same file at once keep the last write. What a
// memory holds and how a change applies are memory.mjs's.
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { applyChange, emptyMemory, memoryFileName, memoryFrom } from "./memory.mjs";

/**
 * Write a file whole, so a reader never sees half of it. From web/runtime/swarm-state.mjs `writeWhole`.
 * @param {string} file
 * @param {string} text
 * @returns {Promise<void>}
 */
export async function writeWhole(file, text) {
  await mkdir(dirname(file), { recursive: true });
  const temporary = `${file}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`;
  await writeFile(temporary, text);
  await rename(temporary, file);
}

/**
 * A store of the memory files in one folder.
 * @param {string} folder
 * @returns {{ file: (swarmId: string) => string, read: (swarmId: string) => Promise<import("./memory.mjs").Memory>,
 *   change: (swarmId: string, key: string, value: string | null, by: string) => Promise<{ ok: true, memory: import("./memory.mjs").Memory, unchanged?: true } | { ok: false, message: string }> }}
 */
export function createStore(folder) {
  /** The last change queued on each file, so changes to one file run in order. */
  const queues = new Map();
  const file = (swarmId) => join(folder, memoryFileName(swarmId));

  async function read(swarmId) {
    try {
      return memoryFrom(JSON.parse(await readFile(file(swarmId), "utf8")));
    } catch {
      return emptyMemory();
    }
  }

  function change(swarmId, key, value, by) {
    const path = file(swarmId);
    const run = async () => {
      const result = applyChange(await read(swarmId), key, value, by);
      if (result.ok && !result.unchanged) await writeWhole(path, `${JSON.stringify(result.memory, null, 2)}\n`);
      return result;
    };
    const queued = (queues.get(path) ?? Promise.resolve()).then(run, run);
    queues.set(path, queued.catch(() => {}));
    return queued;
  }

  return { file, read, change };
}
