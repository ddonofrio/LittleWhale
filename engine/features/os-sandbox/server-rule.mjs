// Which loopback ports are served by a run's own commands, as plain functions: which processes descend from the
// commands the launcher started, which ports they alone listen on, and the readers of the system's process and
// socket tables. It runs nothing; servers.mjs reads the tables and applies these.

/** How much later than its launch, in milliseconds, a launch's process may seem to start: ps counts whole seconds. */
export const START_SLACK_MS = 5_000;

/**
 * @typedef {{ pid: number, ppid: number, pgid: number, startedAt: number }} ProcessRow  startedAt: milliseconds
 * @typedef {{ pid: number, at: number }} Launch  the process a launch began as, which led a group of its own, and when
 * @typedef {{ port: number, socket: string }} Listener  socket: what tells one listening socket from another
 */

/**
 * The launches that still have a process: one with the launch's number, or in its group. A number the system has
 * given to a later process is no launch's.
 * @param {ProcessRow[]} processes
 * @param {Launch[]} launches
 * @returns {Launch[]}
 */
export function liveLaunches(processes, launches) {
  const byPid = new Map(processes.map((row) => [row.pid, row]));
  const groups = new Set(processes.map((row) => row.pgid));
  return launches.filter(({ pid, at }) => {
    const leader = byPid.get(pid);
    return leader ? leader.startedAt <= at + START_SLACK_MS : groups.has(pid);
  });
}

/**
 * The processes that descend from the launches: in a launch's process group, which a process keeps when its shell
 * ends and it is left without a parent, or with a parent chain that leads to one.
 * @param {ProcessRow[]} processes
 * @param {Launch[]} launches
 * @returns {Set<number>}
 */
export function launchMembers(processes, launches) {
  const live = new Set(liveLaunches(processes, launches).map(({ pid }) => pid));
  const byPid = new Map(processes.map((row) => [row.pid, row]));
  const members = new Set();
  if (!live.size) return members;
  for (const row of processes) {
    const seen = new Set();
    for (let at = row; at && !seen.has(at.pid); at = byPid.get(at.ppid)) {
      seen.add(at.pid);
      if (live.has(at.pid) || live.has(at.pgid)) {
        members.add(row.pid);
        break;
      }
    }
  }
  return members;
}

/**
 * The ports only the run listens on. Two programs can listen on one port, each on an address of its own, and which
 * of them a connection reaches depends on the address; so a port with any other listener is not the run's.
 * @param {Listener[]} ours  the sockets the run's processes listen on; one may come once per process that shares it
 * @param {number[]} every  the port of each listening socket of the system
 * @returns {Set<number>}
 */
export function ownedPorts(ours, every) {
  const sockets = new Map();
  for (const { port, socket } of ours) sockets.set(port, (sockets.get(port) ?? new Set()).add(socket));
  return new Set([...sockets].filter(([port, own]) => own.size === every.filter((other) => other === port).length).map(([port]) => port));
}

/**
 * ps's elapsed time (`[[dd-]hh:]mm:ss`) in seconds, or null.
 * @param {string} text
 * @returns {number | null}
 */
export function secondsOf(text) {
  const match = /^(?:(?:(\d+)-)?(\d+):)?(\d+):(\d+)$/.exec(text);
  if (!match) return null;
  const [days, hours, minutes, seconds] = match.slice(1).map((part) => Number(part ?? 0));
  return ((days * 24 + hours) * 60 + minutes) * 60 + seconds;
}

/**
 * The rows of `ps -axo pid=,ppid=,pgid=,etime=`.
 * @param {string} text
 * @param {number} now  milliseconds
 * @returns {ProcessRow[]}
 */
export function parsePs(text, now) {
  return text.split("\n").flatMap((line) => {
    const [pid, ppid, pgid, etime] = line.trim().split(/\s+/);
    const age = secondsOf(etime ?? "");
    return age === null ? [] : [{ pid: Number(pid), ppid: Number(ppid), pgid: Number(pgid), startedAt: now - age * 1000 }];
  });
}

/**
 * The listeners of `lsof -nP -iTCP -sTCP:LISTEN -Fdn`: a `d` field, the socket's address, then its `n` name.
 * @param {string} text
 * @returns {Listener[]}
 */
export function parseLsofListeners(text) {
  const found = [];
  let socket = "";
  for (const line of text.split("\n")) {
    if (line.startsWith("f")) socket = "";
    else if (line.startsWith("d")) socket = line.slice(1);
    else if (line.startsWith("n") && socket) {
      const port = Number(line.slice(line.lastIndexOf(":") + 1));
      if (port) found.push({ port, socket });
    }
  }
  return found;
}

/**
 * The port of each listening socket of `netstat -an -p tcp` on macOS, which shows every user's.
 * @param {string} text
 * @returns {number[]}
 */
export function parseNetstatListeners(text) {
  return text.split("\n").flatMap((line) => {
    const fields = line.trim().split(/\s+/);
    if (!fields[0].startsWith("tcp") || !fields.includes("LISTEN")) return [];
    return [Number(fields[3].slice(fields[3].lastIndexOf(".") + 1))];
  });
}

/**
 * A Linux `/proc/<pid>/stat` line, or null when it is not one.
 * @param {string} text
 * @param {number} now  milliseconds
 * @param {number} uptime  the system's, in seconds
 * @returns {ProcessRow | null}
 */
export function parseProcStat(text, now, uptime) {
  const close = text.lastIndexOf(")");
  const rest = text.slice(close + 2).trim().split(/\s+/);
  if (close < 0 || rest.length < 20) return null;
  // The start time counts from boot in ticks, a hundred a second on every Linux Node runs on.
  return { pid: Number.parseInt(text, 10), ppid: Number(rest[1]), pgid: Number(rest[2]), startedAt: now - (uptime - Number(rest[19]) / 100) * 1000 };
}

/**
 * The listening sockets of Linux's `/proc/net/tcp` or `tcp6`, each known by its inode.
 * @param {string} text
 * @returns {Listener[]}
 */
export function parseProcNetTcp(text) {
  return text.split("\n").flatMap((line) => {
    const fields = line.trim().split(/\s+/);
    // 0A is TCP_LISTEN.
    return fields[3] === "0A" ? [{ port: Number.parseInt(fields[1].slice(fields[1].lastIndexOf(":") + 1), 16), socket: fields[9] }] : [];
  });
}
