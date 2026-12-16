// The swarm's episodic memory as plain values: what a memory holds, a change to it, its text, and the notices an
// agent reads of it. A memory is `{ version, entries: { key: value }, changes: [{ version, key, value?, deleted?,
// by }] }`; the changes are kept so an agent that was not stepping still hears of each. Reading and writing the
// file is store.mjs's. Ported from web/runtime/swarm-state.mjs.

/** The longest key, in characters. From web/runtime/swarm-state.mjs `KEY_MAX`. */
export const KEY_MAX = 128;

/** The changes a memory keeps, so agents that were not stepping still hear of them. From web/runtime/swarm-state.mjs `KEPT_CHANGES`. */
export const KEPT_CHANGES = 200;

/** Sent to the model when memory_write or memory_delete gets an empty key. From web/runtime/swarm-state.mjs. */
export const EMPTY_KEY_TEXT = "The key is empty.";

/** Sent to the model when a key is too long. From web/runtime/swarm-state.mjs. */
export const LONG_KEY_TEXT = `The key is longer than ${KEY_MAX} characters.`;

/** The text memory_read returns when the memory has no key. From web/runtime/swarm-state.mjs. */
export const EMPTY_MEMORY_TEXT = "The swarm's episodic memory is empty.";

/**
 * The most keys memory_read names when asked for a key the memory does not hold: enough for a model that
 * misremembered a name to see the right one, few enough that the answer stays short in a small model's window.
 * LittleWhale's own.
 */
export const LISTED_KEYS = 20;

/**
 * memory_read's result when the memory does not hold the key: an answer, not a failure, as the memory was asked
 * whether it holds the key. It names the keys the memory holds, one per line as a whole read gives them, the first
 * LISTED_KEYS only, or says the memory is empty.
 * @param {string} key
 * @param {Record<string, string>} entries
 * @returns {string}
 */
export function missingKeyText(key, entries) {
  const keys = Object.keys(entries);
  const head = `"${key}" is not in the memory.`;
  if (!keys.length) return `${head} ${EMPTY_MEMORY_TEXT}`;
  const lines = [`${head} The keys it holds:`, ...keys.slice(0, LISTED_KEYS)];
  if (keys.length > LISTED_KEYS) lines.push(`and ${keys.length - LISTED_KEYS} more; memory_read without a key reads them all.`);
  return lines.join("\n");
}

/**
 * memory_write's result. From web/runtime/cordis/swarm-tools.mjs.
 * @param {string} key
 * @returns {string}
 */
export function setText(key) {
  return `Set "${key}".`;
}

/**
 * memory_delete's result when the memory does not hold the key: the removal has succeeded, as the memory is as asked,
 * and nothing was written.
 * @param {string} key
 * @returns {string}
 */
export function absentText(key) {
  return `"${key}" is not in the memory; nothing changed.`;
}

/**
 * memory_delete's result. From web/runtime/cordis/swarm-tools.mjs.
 * @param {string} key
 * @returns {string}
 */
export function removedText(key) {
  return `Removed "${key}".`;
}

/** @typedef {{ version: number, key: string, value?: string, deleted?: true, by: string }} Change */
/** @typedef {{ version: number, entries: Record<string, string>, changes: Change[] }} Memory */

/**
 * An empty memory.
 * @returns {Memory}
 */
export function emptyMemory() {
  return { version: 0, entries: {}, changes: [] };
}

/**
 * A memory from what a file held: anything malformed reads as empty, a field at a time.
 * @param {unknown} value
 * @returns {Memory}
 */
export function memoryFrom(value) {
  const object = value && typeof value === "object" && !Array.isArray(value) ? value : {};
  const version = Number.isInteger(object.version) && object.version >= 0 ? object.version : 0;
  const entries = {};
  if (object.entries && typeof object.entries === "object" && !Array.isArray(object.entries)) {
    for (const [key, item] of Object.entries(object.entries)) if (typeof item === "string") entries[key] = item;
  }
  const changes = Array.isArray(object.changes) ? object.changes.filter((change) => change && Number.isInteger(change.version) && typeof change.key === "string") : [];
  return { version, entries, changes };
}

/**
 * What is wrong with a key, or null.
 * @param {unknown} key
 * @returns {string | null}  the sentence the model reads
 */
export function keyProblem(key) {
  if (typeof key !== "string" || !key.trim()) return EMPTY_KEY_TEXT;
  if (key.length > KEY_MAX) return LONG_KEY_TEXT;
  return null;
}

/**
 * The memory after one change: a key set to a value, or removed (`value` null). Removing a key the memory does not
 * hold succeeds with the memory as it was and `unchanged`, so nothing is written and no agent is told of a change.
 * From web/runtime/swarm-state.mjs `changeMemory`.
 * @param {Memory} memory
 * @param {string} key
 * @param {string | null} value
 * @param {string} by  the name of the agent that made the change
 * @returns {{ ok: true, memory: Memory, unchanged?: true } | { ok: false, message: string }}
 */
export function applyChange(memory, key, value, by) {
  const problem = keyProblem(key);
  if (problem) return { ok: false, message: problem };
  if (value === null && !Object.hasOwn(memory.entries, key)) return { ok: true, unchanged: true, memory };
  const version = memory.version + 1;
  const entries = { ...memory.entries };
  if (value === null) delete entries[key];
  else entries[key] = value;
  const change = value === null ? { version, key, deleted: true, by } : { version, key, value, by };
  return { ok: true, memory: { version, entries, changes: [...memory.changes, change].slice(-KEPT_CHANGES) } };
}

/**
 * The memory as text: one `key: value` per key. From web/runtime/swarm-state.mjs.
 * @param {Record<string, string>} entries
 * @returns {string}
 */
export function memoryText(entries) {
  const keys = Object.keys(entries);
  if (!keys.length) return EMPTY_MEMORY_TEXT;
  return keys.map((key) => `${key}: ${entries[key]}`).join("\n");
}

/**
 * The notice an agent reads at a step: at its first step (`seen` undefined), the memory as it is, when it holds
 * anything; later, the changes after `seen` that other agents made; null when there is nothing to tell. Sent as a
 * user message before the step's request. From web/runtime/swarm-state.mjs `memoryNotice`.
 * @param {Memory} memory
 * @param {number | undefined} seen  the version the agent last heard of
 * @param {string} self  the agent's name; its own changes are not told back to it
 * @returns {string | null}
 */
export function memoryNotice(memory, seen, self) {
  if (seen === undefined) {
    if (!Object.keys(memory.entries).length) return null;
    return `The swarm's episodic memory, as it is now:\n${memoryText(memory.entries)}`;
  }
  const changes = memory.changes.filter((change) => change.version > seen && change.by !== self);
  if (!changes.length) return null;
  const lines = changes.map((change) => (change.deleted ? `- ${change.by} removed "${change.key}"` : `- ${change.by} set "${change.key}" to: ${change.value}`));
  return `The swarm's episodic memory changed:\n${lines.join("\n")}`;
}

/**
 * The file name of a swarm's memory: the swarm's id, which a definition keeps to letters, digits, dots, hyphens,
 * and underscores, so it is a safe file name as it is.
 * @param {string} swarmId
 * @returns {string}
 */
export function memoryFileName(swarmId) {
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(swarmId)) throw new Error(`The swarm id ${JSON.stringify(swarmId)} is not a safe file name; check the definition first.`);
  return `${swarmId}.json`;
}
