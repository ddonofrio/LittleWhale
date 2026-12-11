// The sessions DeepSeek Harness keeps in the engine's home, read from the host side without a runtime: each session's
// log is `<home>/dsh/sessions/--<folder>--/<session>/session.v4.jsonl.zstd`, a header line then one line per event,
// in Zstandard frames, one per batch the runtime wrote. This module lists them, reads one, and removes a session's
// folder. A log being written may end in a frame cut short; its complete frames are read and the rest left out. A
// read is kept while its file's size and time are unchanged. Deciding what to list, sweep, or refuse is the caller's
// (index.mjs, features/session-store/rules.mjs).
import { readdir, readFile, rm, stat } from "node:fs/promises";
import { join, resolve, sep } from "node:path";
import { zstdDecompressSync } from "node:zlib";

/** The log file of the session format this engine's runtime writes, compressed and plain. */
export const LOG_FILES = ["session.v4.jsonl.zstd", "session.v4.jsonl"];

/** The magic number that opens a Zstandard frame, and the range of those of a skippable frame. */
const ZSTD_MAGIC = 0xfd2fb528;
const SKIPPABLE_MIN = 0x184d2a50;
const SKIPPABLE_MAX = 0x184d2a5f;

/**
 * The byte ranges of the complete Zstandard frames at the start of a buffer, in order. A frame cut short, or bytes
 * that are no frame, end the list. Follows the frame format of RFC 8878, section 3.1.
 * @param {Buffer} bytes
 * @returns {{ start: number, end: number }[]}
 */
export function zstdFrames(bytes) {
  const frames = [];
  let offset = 0;
  while (offset + 4 <= bytes.length) {
    const magic = bytes.readUInt32LE(offset);
    if (magic >= SKIPPABLE_MIN && magic <= SKIPPABLE_MAX) {
      if (offset + 8 > bytes.length) break;
      const end = offset + 8 + bytes.readUInt32LE(offset + 4);
      if (end > bytes.length) break;
      offset = end;
      continue;
    }
    if (magic !== ZSTD_MAGIC || offset + 5 > bytes.length) break;
    const descriptor = bytes[offset + 4];
    const sizeFlag = descriptor >> 6;
    const singleSegment = (descriptor >> 5) & 1;
    const checksum = (descriptor >> 2) & 1;
    const dictionaryFlag = descriptor & 3;
    const sizeBytes = [singleSegment ? 1 : 0, 2, 4, 8][sizeFlag];
    let cursor = offset + 5 + (singleSegment ? 0 : 1) + [0, 1, 2, 4][dictionaryFlag] + sizeBytes;
    let last = false;
    let cut = false;
    while (!last) {
      if (cursor + 3 > bytes.length) {
        cut = true;
        break;
      }
      const header = bytes[cursor] | (bytes[cursor + 1] << 8) | (bytes[cursor + 2] << 16);
      last = (header & 1) === 1;
      const type = (header >> 1) & 3;
      const size = header >>> 3;
      cursor += 3 + (type === 1 ? 1 : size);
      if (cursor > bytes.length) {
        cut = true;
        break;
      }
    }
    if (cut) break;
    cursor += checksum ? 4 : 0;
    if (cursor > bytes.length) break;
    frames.push({ start: offset, end: cursor });
    offset = cursor;
  }
  return frames;
}

/**
 * The text of a log file: a plain log as it is; a compressed one decoded frame by frame, as far as its frames are
 * complete.
 * @param {Buffer} bytes
 * @param {boolean} compressed
 * @returns {string}
 */
export function logText(bytes, compressed) {
  if (!compressed) return bytes.toString("utf8");
  try {
    return zstdDecompressSync(bytes).toString("utf8");
  } catch {
    return zstdFrames(bytes)
      .map(({ start, end }) => {
        try {
          return zstdDecompressSync(bytes.subarray(start, end)).toString("utf8");
        } catch {
          return "";
        }
      })
      .join("");
  }
}

/**
 * A log's header and events, from its text. A line that is no JSON (the end of a line cut short) is left out.
 * @param {string} text
 * @returns {{ header: object, events: { type: string, seq: number, time: number, data: any }[] } | null}  null without a header
 */
export function parseLog(text) {
  const lines = text.split("\n");
  let header = null;
  const events = [];
  for (const line of lines) {
    if (!line.trim()) continue;
    let value;
    try {
      value = JSON.parse(line);
    } catch {
      continue;
    }
    if (!header) {
      if (value?.type !== "session" || typeof value.id !== "string") return null;
      header = value;
      continue;
    }
    if (typeof value?.type === "string") events.push(value);
  }
  return header ? { header, events } : null;
}

/**
 * The sessions under a root folder of DeepSeek Harness's session logs.
 * @param {{ root: string }} options  `<home>/dsh/sessions`
 */
export function createSessionStore({ root }) {
  const base = resolve(root);
  /** Reads, by file, kept while the file's size and time are unchanged. */
  const cache = new Map();

  /** Every session folder with its log file, whether compressed, and its stats. */
  async function files() {
    const found = [];
    let projects;
    try {
      projects = await readdir(base, { withFileTypes: true });
    } catch {
      return found;
    }
    for (const project of projects) {
      if (!project.isDirectory()) continue;
      let sessions;
      try {
        sessions = await readdir(join(base, project.name), { withFileTypes: true });
      } catch {
        continue;
      }
      for (const session of sessions) {
        if (!session.isDirectory()) continue;
        const dir = join(base, project.name, session.name);
        for (const name of LOG_FILES) {
          const file = join(dir, name);
          const info = await stat(file).catch(() => null);
          if (!info?.isFile()) continue;
          found.push({ dir, file, compressed: name.endsWith(".zstd"), size: info.size, updatedAt: info.mtimeMs });
          break;
        }
      }
    }
    return found;
  }

  /** One log, read and parsed, from the cache when its file is unchanged. */
  async function load(entry) {
    const kept = cache.get(entry.file);
    if (kept && kept.size === entry.size && kept.updatedAt === entry.updatedAt) return kept.log;
    let log = null;
    try {
      log = parseLog(logText(await readFile(entry.file), entry.compressed));
    } catch {
      log = null;
    }
    cache.set(entry.file, { size: entry.size, updatedAt: entry.updatedAt, log });
    return log;
  }

  return {
    root: base,
    /**
     * Every readable session: its header, its events, its folder on disk, and when its log last changed.
     * @returns {Promise<{ header: object, events: object[], dir: string, updatedAt: number }[]>}
     */
    async all() {
      const out = [];
      for (const entry of await files()) {
        const log = await load(entry);
        if (log) out.push({ ...log, dir: entry.dir, updatedAt: entry.updatedAt });
      }
      return out;
    },
    /**
     * Remove session folders, each only when it lies under the root.
     * @param {string[]} dirs
     */
    async remove(dirs) {
      for (const dir of dirs) {
        const path = resolve(dir);
        if (!path.startsWith(base + sep)) throw new Error(`${path} is not a session folder under ${base}.`);
        await rm(path, { recursive: true, force: true });
        for (const file of cache.keys()) if (file.startsWith(path + sep)) cache.delete(file);
      }
    },
  };
}
