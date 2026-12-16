// The read-before-edit rule: what an agent's session has seen of each file, and what a write, an edit, or a delete
// of that file may do from it. A session's observations are kept by the session object (weakly), so a session that
// ends frees them, and a resumed session, which is a new object, starts with none. The rule does no file access: it
// turns what was seen into the guard DeepSeek Harness's file provider checks atomically (create only if absent,
// replace or edit only at the version read), and, given what is at the path now, settles the guard of a file the
// session read that is no longer there. plugin.mjs looks at the path and applies the rule to the `fs/*` events of
// DeepSeek Harness's file tools, for the agents whose option is on.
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
 * The reason an edit of a file the session read, at a path that now holds nothing, is refused with (code
 * `FS_NOT_FOUND`, which DeepSeek Harness's file tools pass on as it is). It says what is true and what creates the
 * file, since the read the provider's own reason would ask for cannot be done.
 * @param {string} path  the path as the tool shows it
 * @returns {string}
 */
export function goneText(path) {
  return `cannot edit "${path}": the file no longer exists — write creates it with its whole content`;
}

/**
 * @typedef {{ kind: "present", version: unknown } | { kind: "absent" }} Observation
 * @typedef {{ targetKey: string, displayPath: string }} Target
 * @typedef {{ type: string } | undefined} AtPath  what is at the path now: a file, a directory, or something else;
 *   undefined when it holds nothing
 */

/**
 * The guard of a write once the path has been looked at. A write gives the whole content, so where nothing is now
 * there is nothing to lose: it creates the file, whatever the session saw there before. A file there, changed or
 * not, or a directory, keeps the guard, which the provider checks.
 * @param {{ kind: "createIfAbsent" } | { kind: "replaceIfVersion", version: unknown }} intent  the guard from what was seen
 * @param {AtPath} now
 * @returns {{ kind: "createIfAbsent" } | { kind: "replaceIfVersion", version: unknown }}
 */
export function writeIntentNow(intent, now) {
  return intent.kind === "replaceIfVersion" && now === undefined ? { kind: "createIfAbsent" } : intent;
}

/**
 * The guard of an edit of a file the session read, once the path has been looked at: where nothing is now, the edit
 * is refused as gone (goneText); anything there keeps the guard, which the provider checks.
 * @param {{ version: unknown }} decision  the guard from what was seen
 * @param {AtPath} now
 * @param {string} path  the path as the tool shows it
 * @returns {{ version: unknown } | { error: { code: string, message: string } }}
 */
export function editIntentNow(decision, now, path) {
  return now === undefined ? { error: { code: "FS_NOT_FOUND", message: goneText(path) } } : decision;
}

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
