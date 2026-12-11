// The file-history-revert feature's store: the engine-private record of what happened to an environment's files,
// kept in the engine's home (never inside the environment, where an agent could change it). It holds the known
// state of each file (its key and content), the contents themselves (blobs named by their SHA-256), the records of
// changes (one JSON line each), and the branches revert made. It reads the environment (a walk, or git's listing
// when the environment is a git checkout, so .gitignore is honored) and writes files back when a revert asks. What
// counts as a change and what a revert does are rules.mjs's.
//
// Ported from Unsloth Studio (AGPL-3.0, commit 2453070), studio/backend/core/inference/file_history.py (`_capture`,
// `_sync`, `_walk_sync`, `_safe_write`, `_safe_unlink`, the budgets) and tools.py (`_snapshot_workdir_views`: the
// skipped folders and the walk's caps).
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { appendFile, chmod, lstat, mkdir, readdir, readFile, realpath, rename, stat, unlink, writeFile } from "node:fs/promises";
import { dirname, join, relative, sep } from "node:path";
import { isInside } from "../environment/rule.mjs";
import { GIT_TIMEOUT_MS, MAX_WALK_FILES, MAX_WALK_FOLDERS, settle, snapshotChanges, tracked, walksInto } from "./rules.mjs";

/** Bytes of content one sync copies at most; past it a changed file is untracked (Unsloth Studio's `CALL_BUDGET_BYTES`, 256 MiB). */
export const SYNC_BUDGET_BYTES = 256 * 1024 * 1024;

/**
 * The store's folder for an environment, under the engine's history folder: one per environment folder.
 * @param {string} historyRoot  the engine's `file-history` folder
 * @param {string} environment  the environment's real path
 * @returns {string}
 */
export function storeFolder(historyRoot, environment) {
  return join(historyRoot, createHash("sha256").update(environment).digest("hex").slice(0, 16));
}

/** A path relative to the environment, with forward slashes. */
function relOf(environment, path) {
  return relative(environment, path).split(sep).join("/");
}

/** A file's key: what changes when it is written. */
function keyOf(info) {
  return `${info.mtimeNs}:${info.size}:${info.ino}`;
}

/** Write a file whole, or not at all: to a temporary name beside it, then renamed over it. */
async function writeWhole(path, data, mode) {
  const temporary = `${path}.lw-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  await writeFile(temporary, data, mode === null || mode === undefined ? {} : { mode });
  if (mode !== null && mode !== undefined) await chmod(temporary, mode);
  await rename(temporary, path);
}

/**
 * The files git lists in a checkout: tracked and untracked, without the ignored ones.
 * @param {string} environment
 * @returns {Promise<string[] | null>}  null when git cannot list them
 */
function gitFiles(environment) {
  return new Promise((resolve) => {
    execFile("git", ["-C", environment, "ls-files", "-z", "--cached", "--others", "--exclude-standard"], { timeout: GIT_TIMEOUT_MS, maxBuffer: 64 * 1024 * 1024 }, (error, stdout) => {
      if (error) return resolve(null);
      resolve(stdout.split("\0").filter((name) => name && !name.endsWith("/")));
    });
  });
}

/**
 * Open (or start) the store of one environment.
 * @param {object} input
 * @param {string} input.folder  the store's folder
 * @param {string} input.environment  the environment's real path
 * @param {number} input.maxFileBytes  files larger are untracked
 * @param {() => Date} [input.now]
 */
export async function openStore({ folder, environment, maxFileBytes, now = () => new Date() }) {
  await mkdir(join(folder, "blobs"), { recursive: true });
  const statePath = join(folder, "state.json");
  const recordsPath = join(folder, "records.jsonl");
  const branchesPath = join(folder, "branches.json");

  const readJson = async (path, fallback) => {
    try {
      return JSON.parse(await readFile(path, "utf8"));
    } catch {
      return fallback;
    }
  };
  const saved = await readJson(statePath, null);
  let baselined = saved !== null;
  /** @type {Record<string, import("./rules.mjs").Entry>} */
  let state = saved?.files ?? {};
  /** @type {import("./rules.mjs").HistoryRecord[]} */
  const records = [];
  try {
    for (const line of (await readFile(recordsPath, "utf8")).split("\n")) {
      if (!line.trim()) continue;
      try {
        records.push(JSON.parse(line));
      } catch {
        // A line torn by a crash: the records before it stand.
      }
    }
  } catch {
    // No records yet.
  }
  let branches = await readJson(branchesPath, {});

  const blobPath = (hash) => join(folder, "blobs", hash.slice(0, 2), hash);

  async function putBlob(data) {
    const hash = createHash("sha256").update(data).digest("hex");
    const path = blobPath(hash);
    if (!existsSync(path)) {
      await mkdir(dirname(path), { recursive: true });
      await writeWhole(path, data, null);
    }
    return hash;
  }

  /** Read one file into an entry, within the sync's budget. */
  async function capture(rel, key, info, budget) {
    const untracked = { key, kind: "untracked", blob: null, mode: Number(info.mode & 0o777n) };
    if (info.size > BigInt(maxFileBytes) || BigInt(budget.left) < info.size) return untracked;
    let data;
    try {
      data = await readFile(join(environment, rel));
    } catch {
      return untracked;
    }
    if (data.length > maxFileBytes) return untracked;
    budget.left -= data.length;
    return { key, kind: "blob", blob: await putBlob(data), mode: Number(info.mode & 0o777n) };
  }

  /** The regular files of the environment, as `path → key`, and whether every one was reached. */
  async function walk() {
    const snapshot = {};
    const infos = {};
    if (existsSync(join(environment, ".git"))) {
      const listed = await gitFiles(environment);
      if (listed) {
        await Promise.all(listed.filter(tracked).slice(0, MAX_WALK_FILES).map(async (rel) => {
          try {
            const info = await lstat(join(environment, rel), { bigint: true });
            if (!info.isFile()) return;
            snapshot[rel] = keyOf(info);
            infos[rel] = info;
          } catch {
            // Listed by git, gone from the folder.
          }
        }));
        return { snapshot, infos, complete: listed.length <= MAX_WALK_FILES };
      }
    }
    let files = 0;
    let folders = 0;
    const pending = [environment];
    while (pending.length) {
      const current = pending.shift();
      if (++folders > MAX_WALK_FOLDERS) return { snapshot, infos, complete: false };
      let entries;
      try {
        entries = await readdir(current, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const item of entries) {
        const path = join(current, item.name);
        const rel = relOf(environment, path);
        if (item.isDirectory()) {
          if (walksInto(item.name) && tracked(`${rel}/`) && !existsSync(join(path, "pyvenv.cfg"))) pending.push(path);
          continue;
        }
        if (!item.isFile() || !tracked(rel)) continue;
        if (++files > MAX_WALK_FILES) return { snapshot, infos, complete: false };
        try {
          const info = await lstat(path, { bigint: true });
          snapshot[rel] = keyOf(info);
          infos[rel] = info;
        } catch {
          // Gone between the listing and the look.
        }
      }
    }
    return { snapshot, infos, complete: true };
  }

  /** Look at named files one by one. */
  async function probe(rels) {
    const snapshot = {};
    const infos = {};
    await Promise.all(rels.filter(tracked).map(async (rel) => {
      try {
        const info = await lstat(join(environment, rel), { bigint: true });
        if (!info.isFile()) return;
        snapshot[rel] = keyOf(info);
        infos[rel] = info;
      } catch {
        // Not there.
      }
    }));
    return { snapshot, infos };
  }

  async function saveState() {
    await writeWhole(statePath, JSON.stringify({ version: 1, files: state }), null);
  }

  return {
    /** Whether the environment's files are a git checkout, whose listing honors .gitignore. */
    get git() {
      return existsSync(join(environment, ".git"));
    },
    /** Whether a first sync has recorded where history starts. */
    get baselined() {
      return baselined;
    },
    /**
     * Bring the known state up to the environment and return what changed. With `paths`, only those files are
     * looked at; otherwise the environment is walked, and every known file and every `extra` one is looked at too,
     * so a file no walk reaches (inside a dot folder, past the caps) is never taken for gone. The first sync of an
     * environment is where history starts: it records the state and returns no change.
     * @param {{ paths?: string[], extra?: string[] }} [options]
     * @returns {Promise<{ path: string, before: import("./rules.mjs").Side, after: import("./rules.mjs").Side }[]>}
     */
    async sync({ paths, extra = [] } = {}) {
      let snapshot;
      let infos;
      if (paths) {
        ({ snapshot, infos } = await probe(paths));
      } else {
        const walked = await walk();
        const missed = [...new Set([...Object.keys(state), ...extra])].filter((rel) => !Object.hasOwn(walked.snapshot, rel));
        const probed = await probe(missed);
        snapshot = { ...probed.snapshot, ...walked.snapshot };
        infos = { ...probed.infos, ...walked.infos };
      }
      const { read, gone } = snapshotChanges(state, snapshot, paths ? { paths: paths.filter(tracked) } : { complete: true });
      const budget = { left: SYNC_BUDGET_BYTES };
      const captured = {};
      for (const rel of read) captured[rel] = await capture(rel, snapshot[rel], infos[rel], budget);
      const settled = settle(state, captured, gone);
      state = settled.state;
      const first = !baselined;
      baselined = true;
      await saveState();
      return first ? [] : settled.changes;
    },
    /**
     * Keep a record of changes; none is kept for no change.
     * @param {Omit<import("./rules.mjs").HistoryRecord, "id" | "at" | "files">} fields
     * @param {{ path: string, before: object, after: object }[]} changes
     * @returns {Promise<import("./rules.mjs").HistoryRecord | null>}
     */
    async record(fields, changes) {
      if (!changes.length) return null;
      const record = { id: (records.at(-1)?.id ?? 0) + 1, at: now().toISOString(), ambiguous: false, ...fields, files: changes };
      records.push(record);
      await appendFile(recordsPath, `${JSON.stringify(record)}\n`);
      return record;
    },
    /** Every record, in order. */
    records: () => records,
    /** The branches revert made: branch session → `{ parent, before }`. */
    branches: () => branches,
    /**
     * Remember that a session branched from another before one of its turns.
     * @param {string} child
     * @param {string} parent
     * @param {number} before
     */
    async addBranch(child, parent, before) {
      branches = { ...branches, [child]: { parent, before } };
      await writeWhole(branchesPath, JSON.stringify(branches), null);
    },
    /** The known state of every file. */
    state: () => state,
    /**
     * A side's text, for a diff: null for a file that did not exist or is untracked.
     * @param {import("./rules.mjs").Side} side
     * @returns {Promise<string | null>}
     */
    async text(side) {
      if (side.kind !== "blob" || !side.blob) return null;
      try {
        return await readFile(blobPath(side.blob), "utf8");
      } catch {
        return null;
      }
    },
    /**
     * Put a file back as a side says: its content written whole, or the file removed. A path whose folder leads out
     * of the environment through a link is refused.
     * @param {string} rel
     * @param {import("./rules.mjs").Side} side
     */
    async put(rel, side) {
      const path = join(environment, rel);
      let parent = dirname(path);
      while (!existsSync(parent)) parent = dirname(parent);
      if (!isInside(environment, await realpath(parent))) throw new Error("its folder leads outside the environment");
      if (side.kind === "absent") {
        const info = await lstat(path).catch(() => null);
        if (info && !info.isDirectory()) await unlink(path);
        return;
      }
      const data = await readFile(blobPath(side.blob));
      await mkdir(dirname(path), { recursive: true });
      if (!isInside(environment, await realpath(dirname(path)))) throw new Error("its folder leads outside the environment");
      const current = await stat(path).catch(() => null);
      if (current?.isDirectory()) throw new Error("a folder has its name");
      await writeWhole(path, data, side.mode);
    },
  };
}
