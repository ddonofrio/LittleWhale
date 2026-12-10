// Where "always" approvals are kept, by how long they last: a turn's in memory, per session, until the session's
// turn ends; an environment's in a file of the engine's home named for the environment's folder, read by every node
// that works in that folder; the engine's in one file of the engine's home, read by every node. The files are out of
// every agent's reach: an approval kept inside the environment could be written by an agent's own tools. It keeps
// rules; it does not decide what they allow (rules.mjs does).
import { createHash, randomBytes } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

/** The version of the files' shape. */
export const FILE_VERSION = 1;

/**
 * The files an engine keeps approvals in, for one environment.
 * @param {string} home  the engine's home
 * @param {string} environment  the environment's real path
 * @returns {{ environment: string, engine: string }}
 */
export function approvalFiles(home, environment) {
  const name = createHash("sha256").update(environment).digest("hex").slice(0, 32);
  return { environment: join(home, "approvals", "environments", `${name}.json`), engine: join(home, "approvals", "engine.json") };
}

/**
 * The rules of an approvals file: an empty list when it is missing or not in the expected shape.
 * @param {string} text
 * @returns {{ permission: string, pattern: string }[]}
 */
export function parseApprovals(text) {
  try {
    const value = JSON.parse(text);
    if (value?.version !== FILE_VERSION || !Array.isArray(value.rules)) return [];
    return value.rules.filter((rule) => typeof rule?.permission === "string" && typeof rule?.pattern === "string").map(({ permission, pattern }) => ({ permission, pattern }));
  } catch {
    return [];
  }
}

/** Read a file's rules; a missing file has none. */
async function readRules(file) {
  try {
    return parseApprovals(await readFile(file, "utf8"));
  } catch {
    return [];
  }
}

/** Write a file's rules at once: to a temporary file, then renamed over it. */
async function writeRules(file, rules) {
  await mkdir(dirname(file), { recursive: true });
  const temporary = `${file}.${randomBytes(4).toString("hex")}.tmp`;
  await writeFile(temporary, `${JSON.stringify({ version: FILE_VERSION, rules }, null, 2)}\n`);
  await rename(temporary, file);
}

/**
 * An approval store for one node.
 * @param {{ environment: string, engine: string }} files
 * @returns {Promise<{ rulesFor: (session: string) => { permission: string, pattern: string }[], save: (scope: string, session: string, rules: { permission: string, pattern: string }[]) => Promise<void>, endTurn: (session: string) => void, dropSession: (session: string) => void }>}
 */
export async function openStore(files) {
  const kept = { environment: await readRules(files.environment), engine: await readRules(files.engine) };
  /** Turn approvals by session. */
  const turns = new Map();
  /** Writes in order, one at a time. */
  let writing = Promise.resolve();
  const add = (list, rules) => {
    for (const rule of rules) if (!list.some((known) => known.permission === rule.permission && known.pattern === rule.pattern)) list.push(rule);
  };
  return {
    rulesFor(session) {
      return [...kept.engine, ...kept.environment, ...(turns.get(session) ?? [])];
    },
    async save(scope, session, rules) {
      if (scope === "turn") {
        if (!turns.has(session)) turns.set(session, []);
        add(turns.get(session), rules);
        return;
      }
      if (scope !== "environment" && scope !== "engine") return;
      // Another node may have saved since this one read the file: read it again and add to what is there.
      writing = writing.catch(() => {}).then(async () => {
        const current = await readRules(files[scope]);
        add(current, kept[scope]);
        add(current, rules);
        kept[scope] = current;
        await writeRules(files[scope], current);
      });
      await writing;
    },
    endTurn(session) {
      turns.delete(session);
    },
    dropSession(session) {
      turns.delete(session);
    },
  };
}
