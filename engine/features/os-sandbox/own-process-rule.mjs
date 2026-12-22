// What the commands that look at and stop processes (`ps`, `top`, `pgrep`, `pkill`, `killall`, `kill`) answer a
// sandboxed command under `ownShell`: the run's own processes and no others. Plain functions of what was typed and
// of the run's processes: the arguments macOS's own `ps` is given for them, the processes a pattern finds, and what a
// `kill` stops and refuses, with the texts. They read no table and send no signal; own-programs.mjs does.
import { constants } from "node:os";

/** The columns of `ps u`, macOS's own, as `-o` keywords: `-u` with a dash means another thing. */
const USER_COLUMNS = "user,pid,%cpu,%mem,vsz,rss,tt,state,start,time,command";

/** What `top` answers: one reading, the busiest first. */
export const TOP_ARGS = ["-r", "-o", "pid,%cpu,%mem,time,rss,state,command"];

/** Letters of `ps` that choose processes. The run's are chosen already, so they add nothing. */
const CHOOSE = new Set("AaCdeTXx");

/** Letters of `ps` that say how to show them, handed on as they are. */
const SHOW = new Set("cEfhjlMmrSvw");

/** Names of columns that Linux's `ps` has under another name. */
const COLUMN_NAMES = { cmd: "command", stime: "start", s: "state", etimes: "etime" };

/** A `-o` value with Linux's names of columns as macOS's. */
const columns = (text) => text.split(",").map((column) => {
  const [name, ...title] = column.split("=");
  return [COLUMN_NAMES[name] ?? name, ...title].join("=");
}).join(",");

/**
 * What a `ps` command line asks for, less the choice of processes: the arguments for macOS's `ps`, and the process
 * numbers it names.
 * @param {string[]} words  what follows `ps`
 * @returns {{ args: string[], pids: number[] | null, header: boolean } | { error: string }}  pids: null when none is named
 */
export function psRequest(words) {
  const args = [];
  let pids = null;
  let header = true;
  const name = (text) => {
    pids = [...(pids ?? []), ...text.split(/[\s,]+/).filter(Boolean).map(Number)];
  };
  for (let at = 0; at < words.length; at++) {
    const word = words[at];
    if (/^[\d,]+$/.test(word)) {
      name(word);
      continue;
    }
    if (word.startsWith("--")) {
      const [option, value = ""] = word.slice(2).split("=");
      if (option === "sort") args.push(/mem|rss|vsz/.test(value) ? "-m" : "-r");
      else if (["no-headers", "no-heading", "noheader", "noheaders"].includes(option)) header = false;
      else if (option === "pid") name(value || words[++at] || "");
      else if (!["forest", "headers", "cols", "columns", "width", "user"].includes(option)) return { error: `ps: --${option} is not available here; macOS's ps has -o, -p, aux, and -ef` };
      continue;
    }
    const dash = word.startsWith("-");
    const letters = dash ? word.slice(1) : word;
    // `u` is a way to show without a dash (`aux`), and also in the `-aux` everybody types; else `-u` names a user.
    const shows = !dash || /^a[a-z]*u|^u[a-z]*x/.test(letters);
    for (let i = 0; i < letters.length; i++) {
      const letter = letters[i];
      const value = () => {
        const rest = letters.slice(i + 1);
        i = letters.length;
        return rest || words[++at] || "";
      };
      if (letter === "u" && shows) args.push("-o", USER_COLUMNS);
      else if (letter === "o" || letter === "O") args.push(`-${letter}`, columns(value()));
      else if (letter === "p" || letter === "q") name(value());
      // Everything the run starts is the same user's, and has no terminal.
      else if ("uUGgt".includes(letter)) value();
      else if (SHOW.has(letter)) args.push(`-${letter}`);
      else if (!CHOOSE.has(letter)) return { error: `ps: illegal option -- ${letter}` };
    }
  }
  if (pids?.some((pid) => !Number.isInteger(pid) || pid < 0)) return { error: "ps: a process number is digits only" };
  return { args, pids, header };
}

/**
 * A process of the run, as its commands see it.
 * @typedef {{ pid: number, ppid: number, pgid: number, startedAt: number, name: string, command: string }} OwnProcess
 */

/**
 * The signal a word names (`-9`, `-KILL`, `-SIGKILL`, `KILL`), or null.
 * @param {string} word
 * @returns {number | null}
 */
export function signalOf(word) {
  const text = word.replace(/^-/, "").toUpperCase();
  if (/^\d+$/.test(text)) return Number(text) <= 31 ? Number(text) : null;
  return constants.signals[text.startsWith("SIG") ? text : `SIG${text}`] ?? null;
}

/**
 * A process and those above it.
 * @param {number} pid
 * @param {{ pid: number, ppid: number }[]} processes
 * @returns {Set<number>}
 */
export function lineage(pid, processes) {
  const parentOf = new Map(processes.map((row) => [row.pid, row.ppid]));
  const line = new Set();
  for (let at = pid; at > 1 && !line.has(at); at = parentOf.get(at) ?? 0) line.add(at);
  return line;
}

/**
 * What a `pgrep`, `pkill`, or `killall` command line finds among the run's processes.
 * @param {"pgrep" | "pkill" | "killall"} program
 * @param {string[]} words  what follows it
 * @param {OwnProcess[]} own
 * @param {Set<number>} [askers]  the program that asks and what started it, which it finds only with `-a`, as macOS's does
 * @returns {{ found: OwnProcess[], signal: number, long: boolean, full: boolean, quiet: boolean, between: string } | { error: string }}
 */
export function findOwn(program, words, own, askers = new Set()) {
  const flags = new Set();
  const patterns = [];
  let signal = constants.signals.SIGTERM;
  let between = "\n";
  let parents = null;
  let groups = null;
  let open = true;
  for (let at = 0; at < words.length; at++) {
    const word = words[at];
    if (!open || !word.startsWith("-") || word === "-") {
      patterns.push(word);
      continue;
    }
    if (word === "--") {
      open = false;
      continue;
    }
    if (word === "-s" || word === "--signal" || word.startsWith("--signal=")) {
      signal = signalOf(word.includes("=") ? word.split("=")[1] : words[++at] ?? "");
    } else if (program !== "pgrep" && signalOf(word) !== null) signal = signalOf(word);
    else {
      for (let i = 1; i < word.length; i++) {
        const letter = word[i];
        if ("dPguUGt".includes(letter)) {
          const value = word.slice(i + 1) || words[++at] || "";
          if (letter === "d") between = value;
          if (letter === "P") parents = value.split(",").map(Number);
          if (letter === "g") groups = value.split(",").map(Number);
          break;
        }
        if (!"afilnoqvxILm".includes(letter)) return { error: `${program}: illegal option -- ${letter}` };
        flags.add(letter);
      }
    }
    if (signal === null) return { error: `${program}: ${word}: no such signal` };
  }
  if (!patterns.length && !parents && !groups) return { error: `${program}: name what to look for, e.g. ${program} ${program === "killall" ? "node" : "-f vite"}` };
  let tests;
  try {
    tests = patterns.map((pattern) => {
      const exact = program === "killall" || flags.has("x");
      return new RegExp(exact ? `^(?:${program === "killall" ? pattern.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") : pattern})$` : pattern, flags.has("i") ? "i" : "");
    });
  } catch {
    return { error: `${program}: ${patterns.join(" ")} is not a regular expression` };
  }
  let found = own.filter((row) => {
    if (askers.has(row.pid) && !flags.has("a")) return false;
    const text = flags.has("f") ? row.command : row.name;
    const matches = (!tests.length || tests.some((test) => test.test(text))) && (!parents || parents.includes(row.ppid)) && (!groups || groups.includes(row.pgid));
    return matches !== flags.has("v");
  });
  if (flags.has("n") || flags.has("o")) {
    const sorted = found.toSorted((a, b) => a.startedAt - b.startedAt || a.pid - b.pid);
    found = sorted.length ? [flags.has("n") ? sorted.at(-1) : sorted[0]] : [];
  }
  return { found, signal, long: flags.has("l"), full: flags.has("f"), quiet: flags.has("q"), between };
}

/**
 * Sent to the model when it would stop a process that is not the run's.
 * @param {string | number} target  as typed
 * @returns {string}
 */
export function notOwnText(target) {
  return `kill: ${target} is not a process of this run; only those can be stopped here. If it holds a port you need, use another port.`;
}

/**
 * Sent to the model when it asks `ps` for a process that runs and is not the run's.
 * @param {number} pid
 * @returns {string}
 */
export function otherProcessText(pid) {
  return `ps: ${pid} is not a process of this run; only those are shown here.`;
}

/** Sent to the model when `killall` finds nothing to stop. */
export const NONE_MATCH = "killall: no process of this run has that name; ps aux lists them.";

/**
 * What a `kill` command line stops, and what it answers.
 * @param {string[]} words  what follows `kill`
 * @param {OwnProcess[]} own
 * @param {(pid: number) => boolean} exists  whether the computer has a process, or a group, of that number
 * @returns {{ signal: number, pids: number[], errors: string[], foreign: boolean } | { error: string }}  foreign: one named is
 *   there and not known as the run's
 */
export function killRequest(words, own, exists) {
  let signal = constants.signals.SIGTERM;
  let at = 0;
  if (words[0] === "-s" || words[0] === "-n") {
    signal = signalOf(words[1] ?? "");
    at = 2;
  } else if (/^-[A-Za-z0-9]+$/.test(words[0] ?? "")) {
    signal = signalOf(words[0]);
    at = 1;
  }
  if (signal === null) return { error: `kill: ${words[at - 1]}: no such signal` };
  if (words[at] === "--") at += 1;
  const targets = words.slice(at);
  if (!targets.length) return { error: "kill: name the process to stop by its number, e.g. kill 4321" };
  const pids = [];
  const errors = [];
  let foreign = false;
  for (const target of targets) {
    const number = Number(target);
    const mine = !/^-?[1-9]\d*$/.test(target) ? null : own.filter((row) => (number < 0 ? row.pgid === -number : row.pid === number)).map((row) => row.pid);
    if (mine === null) errors.push(`kill: ${target}: not a process number`);
    else if (mine.length) pids.push(...mine);
    else if (exists(number)) {
      foreign = true;
      errors.push(notOwnText(target));
    } else errors.push(`kill: ${target}: No such process`);
  }
  return { signal, pids: [...new Set(pids)], errors, foreign };
}
