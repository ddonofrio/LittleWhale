// Which processes the run's own sandboxed commands started, and which loopback ports they serve, looked up when
// somebody asks. Each launch under OS
// isolation first leaves its process number in a folder of the engine's that no sandboxed command can write
// (`mark`, which launch.mjs puts before the sandbox's runner), so what descends from the run's commands is known by
// the system's process table, not by anything a model or a page says. The rule is server-rule.mjs; this file keeps
// the marks and reads the tables, with ps, lsof and netstat on macOS and /proc on Linux. It watches nothing.
import { execFile } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, readlinkSync, realpathSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join, relative } from "node:path";
import { launchMembers, liveLaunches, ownedPorts, parseLsofListeners, parseNetstatListeners, parseProcNetTcp, parseProcStat, parsePs } from "./server-rule.mjs";

/** The longest one of the system's programs may take, in milliseconds: past it, no port is the run's. */
const READ_TIMEOUT_MS = 10_000;

/** A program's output; "" when it is not there or fails. lsof exits 1 when one of the processes has ended. */
const read = (program, args) =>
  new Promise((resolve) => {
    execFile(program, args, { timeout: READ_TIMEOUT_MS, maxBuffer: 64 * 1024 * 1024, env: { LC_ALL: "C" } }, (_error, stdout) => resolve(String(stdout ?? "")));
  });

const readText = (path) => {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return "";
  }
};

/** macOS's tables. */
const darwin = {
  processes: async () => parsePs(await read("/bin/ps", ["-axo", "pid=,ppid=,pgid=,etime="]), Date.now()),
  async listeners(members) {
    const ours = parseLsofListeners(await read("/usr/sbin/lsof", ["-nP", "-a", "-p", [...members].join(","), "-iTCP", "-sTCP:LISTEN", "-Fdn"]));
    // lsof shows this user's sockets only; netstat shows that somebody else listens too.
    return { ours, every: ours.length ? parseNetstatListeners(await read("/usr/sbin/netstat", ["-an", "-p", "tcp"])) : [] };
  },
};

/** Linux's tables. */
const linux = {
  async processes() {
    const uptime = Number.parseFloat(readText("/proc/uptime"));
    const now = Date.now();
    return readdirSync("/proc").filter((name) => /^\d+$/.test(name)).map((pid) => parseProcStat(readText(`/proc/${pid}/stat`), now, uptime)).filter(Boolean);
  },
  async listeners(members) {
    const all = ["tcp", "tcp6"].flatMap((name) => parseProcNetTcp(readText(`/proc/net/${name}`)));
    const held = new Set();
    for (const pid of members) {
      let files = [];
      try {
        files = readdirSync(`/proc/${pid}/fd`);
      } catch {
        // It ended, or is not ours to read.
      }
      for (const file of files) {
        try {
          held.add(/^socket:\[(\d+)\]$/.exec(readlinkSync(`/proc/${pid}/fd/${file}`))?.[1]);
        } catch {
          // Closed meanwhile.
        }
      }
    }
    return { ours: all.filter(({ socket }) => held.has(socket)), every: all.map(({ port }) => port) };
  },
};

/** Each platform's reader; without one, no port is the run's. */
const READERS = { darwin, linux };

/** Whether a path is a folder or inside it. */
const inside = (folder, path) => {
  const rel = relative(folder, path);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
};

/**
 * The servers of one node's sandboxed commands.
 * @param {{ environment: string, base?: string, reader?: typeof darwin }} input  environment: its real path; base: where
 *   the folder of marks is made
 * @returns {{ mark: () => string | null, ports: () => Promise<Set<number>>, family: () => Promise<{ processes: import("./server-rule.mjs").ProcessRow[], members: Set<number> }>, close: () => void }}
 */
export function createServers({ environment, base = tmpdir(), reader = READERS[process.platform] }) {
  let folder;
  let running = null;
  let queued = null;

  const launches = () => {
    if (!folder) return [];
    return readdirSync(folder).flatMap((name) => {
      const info = statSync(join(folder, name), { throwIfNoEntry: false });
      return info ? [{ pid: Number(name), at: info.mtimeMs }] : [];
    });
  };
  const forget = (pid) => rmSync(join(folder, String(pid)), { force: true });

  /** The computer's processes, and which of them the run's commands started. */
  const family = async () => {
    const known = launches();
    if (!known.length) return { processes: [], members: new Set() };
    const processes = await reader.processes();
    // An empty table is a failed read, not a run without processes.
    if (!processes.length) return { processes, members: new Set() };
    const live = liveLaunches(processes, known);
    for (const launch of known) if (!live.includes(launch)) forget(launch.pid);
    return { processes, members: launchMembers(processes, live) };
  };

  const look = async () => {
    const { members } = await family();
    if (!members.size) return new Set();
    const { ours, every } = await reader.listeners(members);
    return ownedPorts(ours, every);
  };

  return {
    /**
     * The folder the next launch leaves its process number in, made at the first one; null where servers cannot be
     * told: no reader for this platform, or a temporary folder the environment holds, so that a command could write
     * a mark of its own.
     */
    mark() {
      if (folder === undefined) {
        try {
          const root = realpathSync(base);
          folder = reader && !inside(environment, root) ? mkdtempSync(join(root, "lw-launches-")) : null;
        } catch (error) {
          process.stderr.write(`littlewhale-os-sandbox: could not make the folder of launches: ${error?.message ?? error}\n`);
          folder = null;
        }
      }
      if (folder) {
        // A launch that ended is forgotten long before the system gives its number to another process.
        for (const { pid } of launches()) if (!alive(pid)) forget(pid);
      }
      return folder;
    },
    /**
     * The ports the run's commands listen on now. Every answer comes from tables read after the question; questions
     * asked while they are read share the next reading.
     */
    ports() {
      if (!running) {
        running = look()
          .catch(() => new Set())
          .finally(() => {
            running = null;
          });
        return running;
      }
      queued ??= running.then(() => {
        queued = null;
        return this.ports();
      });
      return queued;
    },
    /** The computer's processes now, and the numbers of those the run's commands started; read at each question. */
    family,
    /** Remove the folder of marks: from here on, no port is the run's. */
    close() {
      if (folder) rmSync(folder, { recursive: true, force: true });
      folder = null;
    },
  };
}

/** Whether a launch's process, or any of its group, is there. */
function alive(pid) {
  return [pid, -pid].some((target) => {
    try {
      process.kill(target, 0);
      return true;
    } catch (error) {
      return error?.code === "EPERM";
    }
  });
}
