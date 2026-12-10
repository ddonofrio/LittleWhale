// The read-before-edit rule: what an agent's session has seen of each file, and what a write, an edit, or a delete
// of that file may do from it. A session's observations are kept by the session object (weakly), so a session that
// ends frees them, and a resumed session, which is a new object, starts with none. The rule does no file access: it
// turns what was seen into the guard DeepSeek Harness's file provider checks atomically (create only if absent,
// replace or edit only at the version read). plugin.mjs applies it to the `fs/*` events of DeepSeek Harness's file
// tools, for the agents whose option is on.
//
// Ported from DeepSeek Harness (MIT), packages/fs/fs-observation-policy/src/index.ts (`ObservedStateGate`), as of
// LittleWhale's vendor/deepseek tree at commit 1594e6c7afb84ca3802516d1040c5fa7bdb69b92. The texts are its own.

/**
 * The reason a call that changes a file it has not read is refused with (code `FS_NOT_OBSERVED`). DeepSeek
 * Harness's file tools replace it with `cannot modify "<path>": file has not been read — read the file, then retry`.
 * @param {"edit" | "delete"} verb
 * @param {string} path  the path as the tool shows it
 * @returns {string}
 */
export function notObservedText(verb, path) {
  return `${verb} requires reading "${path}" first`;
}

/**
 * The reason an edit or delete of a file the session saw missing is refused with (code `FS_NOT_FOUND`).
 * @param {"edit" | "delete"} verb
 * @param {string} path
 * @returns {string}
 */
export function notFoundText(verb, path) {
  return `cannot ${verb} "${path}": not found`;
}

/**
 * @typedef {{ kind: "present", version: unknown } | { kind: "absent" }} Observation
 * @typedef {{ targetKey: string, displayPath: string }} Target
 */

/**
 * What every session has seen of each file, and the guards that follow from it.
 * @returns {{
 *   observe: (owner: object | undefined, target: Target, observation: Observation) => void,
 *   writeIntent: (owner: object | undefined, target: Target) => { kind: "createIfAbsent" } | { kind: "replaceIfVersion", version: unknown },
 *   requirePresent: (owner: object | undefined, target: Target, verb: "edit" | "delete") => { version: unknown } | { error: { code: string, message: string } },
 *   clear: () => void,
 * }}
 */
export function createGate() {
  let observed = new WeakMap();
  const get = (owner, key) => (owner ? observed.get(owner)?.get(key) : undefined);
  return {
    observe(owner, target, observation) {
      if (!owner) return;
      let byTarget = observed.get(owner);
      if (!byTarget) observed.set(owner, (byTarget = new Map()));
      byTarget.set(target.targetKey, observation);
    },
    writeIntent(owner, target) {
      const prior = get(owner, target.targetKey);
      return prior?.kind === "present" ? { kind: "replaceIfVersion", version: prior.version } : { kind: "createIfAbsent" };
    },
    requirePresent(owner, target, verb) {
      const prior = get(owner, target.targetKey);
      if (!owner || prior === undefined) return { error: { code: "FS_NOT_OBSERVED", message: notObservedText(verb, target.displayPath) } };
      if (prior.kind === "absent") return { error: { code: "FS_NOT_FOUND", message: notFoundText(verb, target.displayPath) } };
      return { version: prior.version };
    },
    clear() {
      observed = new WeakMap();
    },
  };
}
