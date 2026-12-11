// What an agent leaves behind in the node's own folder, so it outlives the node: `agents/<session>.json`, the
// agent's name, agent, swarm, conversation, and plan as it last stopped, and `contexts/<session>.json`, a context
// handed to the agent and not yet taken. Files are written whole (store.mjs `writeWhole`), as the old runtime's
// web/runtime/swarm-state.mjs does, and read back when a node of the same id opens. The engine never removes an
// agent's record; a context file is removed once its agent has taken the context.
import { readdir, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { writeWhole } from "./store.mjs";

/**
 * @typedef {{ session: string, name: string, agentId: string | null, swarmId: string | null, messages: object[], plan: { content: string, status: string }[] | null, stoppedAt: string }} AgentRecord
 * @typedef {{ kind: "full" | "compacted" | "reset", from: string, text: string }} Handed
 */

/** A session id is a file name only when it has no path in it. */
const safe = (session) => /^[A-Za-z0-9_.-]+$/.test(session) && !session.startsWith(".");

/** Every JSON file of a folder, parsed; a missing folder or a broken file reads as nothing. */
async function readAll(folder) {
  let names = [];
  try {
    names = await readdir(folder);
  } catch {
    return [];
  }
  const read = await Promise.all(
    names
      .filter((file) => file.endsWith(".json"))
      .map(async (file) => {
        try {
          return { session: file.slice(0, -".json".length), value: JSON.parse(await readFile(join(folder, file), "utf8")) };
        } catch {
          return null;
        }
      }),
  );
  return read.filter(Boolean);
}

/**
 * The departed agents of one node folder.
 * @param {string} nodeFolder
 */
export function createDeparted(nodeFolder) {
  const agentsFolder = join(nodeFolder, "agents");
  const contextsFolder = join(nodeFolder, "contexts");
  /** @type {Map<string, AgentRecord>} */
  const records = new Map();
  /** The last write queued per file, so writes to one file land in order. */
  const queues = new Map();
  const queued = (file, work) => {
    const next = (queues.get(file) ?? Promise.resolve()).then(work, work);
    queues.set(file, next.catch(() => {}));
    return next;
  };

  return {
    /**
     * Read the records and the pending contexts a node of this id left.
     * @returns {Promise<Map<string, Handed>>}  the pending contexts, by session
     */
    async load() {
      for (const { session, value } of await readAll(agentsFolder)) {
        if (value && typeof value.name === "string" && Array.isArray(value.messages)) records.set(session, { ...value, session });
      }
      const pending = new Map();
      for (const { session, value } of await readAll(contextsFolder)) {
        if (value && ["full", "compacted", "reset"].includes(value.kind)) pending.set(session, { kind: value.kind, from: String(value.from ?? ""), text: String(value.text ?? "") });
      }
      return pending;
    },
    /** A recorded agent by session. */
    get: (session) => records.get(String(session)),
    /** The most recently stopped recorded agent of a name, or undefined. */
    byName: (name) => [...records.values()].filter((record) => record.name === name).sort((a, b) => String(b.stoppedAt).localeCompare(String(a.stoppedAt)))[0],
    /** Every recorded agent. */
    list: () => [...records.values()],
    /**
     * Record an agent as it stopped.
     * @param {AgentRecord} record
     */
    save(record) {
      records.set(record.session, record);
      if (!safe(record.session)) return Promise.resolve();
      const file = join(agentsFolder, `${record.session}.json`);
      return queued(file, () => writeWhole(file, JSON.stringify(record)));
    },
    /**
     * Keep a context handed to an agent until it takes it.
     * @param {string} session
     * @param {Handed} handed
     */
    hand(session, handed) {
      if (!safe(session)) return Promise.resolve();
      const file = join(contextsFolder, `${session}.json`);
      return queued(file, () => writeWhole(file, JSON.stringify(handed)));
    },
    /** Forget a context its agent took. */
    taken(session) {
      if (!safe(session)) return Promise.resolve();
      const file = join(contextsFolder, `${session}.json`);
      return queued(file, () => rm(file, { force: true }));
    },
    /** Resolve once every write queued so far has landed. */
    flush: () => Promise.all([...queues.values()]),
  };
}
