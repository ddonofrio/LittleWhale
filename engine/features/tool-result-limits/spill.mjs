// Saving the whole of a cut tool result inside the environment, where the agent's file tools may read it: one file
// per call under the engine's own folder (rules.mjs, `spillPathOf`), written without replacing any file, and at
// most SPILL_MAX_BYTES. It also moves the files DeepSeek Harness's bash saves a long stream to, which lie in the
// system's temporary folder, into the same folder. File access only; what to save and what the model reads is
// rules.mjs's.
import { copyFile, writeFile } from "node:fs/promises";
import { join, posix, relative, isAbsolute, resolve, sep } from "node:path";
import { makeOwnFolder } from "../../own-folder.mjs";
import { SPILL_MAX_BYTES, bytesOf, replaceShellSpillPaths, shellSpillPaths, spillPathOf } from "./rules.mjs";

/** How many names a file tries before it gives up, when earlier files of the same call took the first ones. */
const MAX_NAMES = 100;

/**
 * Write a file under the environment at the first free name `spillPathOf` gives for the call.
 * @param {string} environment
 * @param {string} agentId
 * @param {string} callId
 * @param {(target: string) => Promise<void>} write  writes the new file at `target`, failing if it exists
 * @returns {Promise<string>}  the path relative to the environment
 */
async function writeFree(environment, agentId, callId, write) {
  for (let n = 1; n <= MAX_NAMES; n += 1) {
    const path = spillPathOf(agentId, callId, n === 1 ? "" : `-${n}`);
    const target = join(environment, path);
    makeOwnFolder(environment, posix.dirname(path));
    try {
      await write(target);
      return path;
    } catch (error) {
      if (error?.code !== "EEXIST") throw error;
    }
  }
  throw new Error(`No free file name for the result of call ${callId} under ${environment}.`);
}

/**
 * Save the whole result of a call, or its first SPILL_MAX_BYTES bytes, inside the environment.
 * @param {{ environment: string, agentId: string, callId: string, text: string }} input
 * @returns {Promise<{ path: string, complete: boolean } | null>}  the path relative to the environment; null when it could not be written
 */
export async function saveResult({ environment, agentId, callId, text }) {
  const complete = bytesOf(text) <= SPILL_MAX_BYTES;
  const body = complete ? text : Buffer.from(text, "utf8").subarray(0, SPILL_MAX_BYTES).toString("utf8").replace(/�$/, "");
  try {
    const path = await writeFree(environment, agentId, callId, (target) => writeFile(target, body, { flag: "wx" }));
    return { path, complete };
  } catch (error) {
    process.stderr.write(`littlewhale-tool-result-limits: the result of ${callId} could not be saved: ${error?.message ?? error}\n`);
    return null;
  }
}

/**
 * A shell result whose saved streams outside the environment are copied into it, with the notices naming the copies.
 * A stream that cannot be copied keeps its old path.
 * @param {{ environment: string, agentId: string, callId: string, text: string }} input
 * @returns {Promise<string>}  the text, changed or not
 */
export async function moveShellSpills({ environment, agentId, callId, text }) {
  const moved = {};
  let index = 0;
  for (const from of shellSpillPaths(text)) {
    index += 1;
    const rel = relative(resolve(environment), resolve(from));
    if (rel === "" || (!rel.startsWith(`..${sep}`) && rel !== ".." && !isAbsolute(rel))) continue;
    try {
      moved[from] = await writeFree(environment, agentId, `${callId}-stream-${index}`, (target) => copyFile(from, target, 1 /* COPYFILE_EXCL */));
    } catch (error) {
      process.stderr.write(`littlewhale-tool-result-limits: ${from} could not be copied into the environment: ${error?.message ?? error}\n`);
    }
  }
  return Object.keys(moved).length ? replaceShellSpillPaths(text, moved) : text;
}
