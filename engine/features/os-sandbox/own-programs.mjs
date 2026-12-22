// The run's own shell programs, for the commands of one node on macOS: a private folder with the programs that stand in
// for `ps`, `top`, `pgrep`, `pkill`, `killall`, `kill`, and `mktemp` (stand-ins.mjs), which a launch gets first on its
// PATH, and the engine's answer to those about processes, on a Unix socket in it. Seatbelt starts no setuid program
// (`ps`, `top`), and lets a command signal only what it started itself, so a server that an earlier command left running
// could be neither seen nor stopped. The engine answers from the system's process table and its own marks of the
// launches (servers.mjs), which no sandboxed command can write, and it shows and signals the run's processes and no
// others. The rules are own-process-rule.mjs; the folder is outside what commands may write, and goes with the node.
import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { findOwn, killRequest, lineage, NONE_MATCH, otherProcessText, psRequest, TOP_ARGS } from "./own-process-rule.mjs";
import { answerText, bashStart, mktempProgram, NOT_KNOWN, PROCESS_PROGRAMS, processProgram } from "./stand-ins.mjs";
import { within } from "./tool-folders.mjs";

/** The longest socket path macOS takes: 104 bytes, its closing zero included. */
const SOCKET_PATH_MAX = 103;

/** The most a question may hold, in characters: a command line is no longer than this on macOS. */
const QUESTION_MAX = 1024 * 1024;

/** A number no process has on macOS, whose highest is 99998: `ps -p` of it prints the header alone. */
const NO_PROCESS = 99_999;

/** What macOS's `ps` prints and how it ended. */
const ps = (args) =>
  new Promise((resolve) => {
    execFile("/bin/ps", args, { maxBuffer: 64 * 1024 * 1024, env: { LC_ALL: "C" } }, (error, stdout, stderr) => resolve({ status: error ? Number(error.code) || 1 : 0, out: String(stdout), errors: String(stderr) }));
  });

/** The rows of `ps -o pid=,<column>=`, by process number. */
const byPid = (text) => new Map(text.split("\n").flatMap((line) => {
  const [, pid, value] = /^\s*(\d+)\s+(.*)$/.exec(line) ?? [];
  return pid ? [[Number(pid), value.trim()]] : [];
}));

/**
 * Make the folder of a node's programs and answer them until it is closed.
 * @param {{ environment: string, family: () => Promise<{ processes: import("./server-rule.mjs").ProcessRow[], members: Set<number> }>, base?: string }} input
 *   environment: its real path; family: servers.mjs's; base: where the folder is made
 * @returns {{ folder: string, bin: string, start: string, close: () => void } | null}  bin: the folder for the PATH; start:
 *   the file for BASH_ENV; null where commands could write the folder, or its socket's path would be too long
 */
export function createOwnPrograms({ environment, family, base = tmpdir() }) {
  const root = realpathSync(base);
  if (within(root, environment)) return null;
  const folder = mkdtempSync(join(root, "lw-own-"));
  const [bin, start, socket] = [join(folder, "bin"), join(folder, "bash-start"), join(folder, "s")];
  const remove = () => rmSync(folder, { recursive: true, force: true });
  if (Buffer.byteLength(socket) > SOCKET_PATH_MAX) {
    remove();
    return null;
  }
  mkdirSync(bin);
  for (const name of PROCESS_PROGRAMS) writeFileSync(join(bin, name), processProgram(name, socket), { mode: 0o755 });
  writeFileSync(join(bin, "mktemp"), mktempProgram(), { mode: 0o755 });
  writeFileSync(start, bashStart(bin));

  /** The computer's processes, the numbers of the run's, and the run's without the program that asks and what it started. */
  const look = async () => {
    const { processes, members } = await family();
    const pids = [...members].join(",");
    const [names, commands] = members.size ? await Promise.all([ps(["-p", pids, "-o", "pid=,ucomm="]), ps(["-ww", "-p", pids, "-o", "pid=,command="])]) : [{ out: "" }, { out: "" }];
    const [nameOf, commandOf] = [byPid(names.out), byPid(commands.out)];
    const own = processes
      .filter((row) => members.has(row.pid) && commandOf.has(row.pid) && !commandOf.get(row.pid).includes(folder))
      .map((row) => ({ ...row, name: nameOf.get(row.pid) ?? "", command: commandOf.get(row.pid) }));
    return { processes, members, own };
  };

  const show = async (args, pids, header = true) => {
    const { out, errors, status } = await ps(["-ww", ...args, "-p", pids.length ? pids.join(",") : String(NO_PROCESS)]);
    return { status, out: header ? out : out.slice(out.indexOf("\n") + 1), errors };
  };

  const stop = (pids, signal) => {
    const errors = [];
    for (const pid of pids) {
      try {
        process.kill(pid, signal);
      } catch (error) {
        errors.push(`kill: ${pid}: ${error?.code === "ESRCH" ? "No such process" : error?.message ?? error}`);
      }
    }
    return errors;
  };

  const answer = async (program, words, asker) => {
    const { processes, members, own } = await look();
    if (program === "top") return show(TOP_ARGS, own.map((row) => row.pid));
    if (program === "ps") {
      const asked = psRequest(words);
      if (asked.error) return { status: 1, errors: asked.error };
      // One named by its number is shown also when it is the program that asks: a bash whose only command is `ps -p $$`
      // becomes that program, under the number it named.
      const shown = await show(asked.args, asked.pids ? asked.pids.filter((pid) => members.has(pid)) : own.map((row) => row.pid), asked.header);
      const others = (asked.pids ?? []).filter((pid) => !members.has(pid) && processes.some((row) => row.pid === pid));
      return { ...shown, errors: [shown.errors, ...others.map(otherProcessText)].filter(Boolean).join("\n") };
    }
    if (program === "kill") {
      const asked = killRequest(words, own, (number) => processes.some((row) => (number < 0 ? row.pgid === -number : row.pid === number)));
      if (asked.error) return { status: 1, errors: asked.error };
      const errors = [...asked.errors, ...stop(asked.pids, asked.signal)];
      return { status: asked.foreign && !asked.pids.length ? NOT_KNOWN : errors.length ? 1 : 0, errors: errors.join("\n") };
    }
    const asked = findOwn(program, words, own, lineage(asker, processes));
    if (asked.error) return { status: 2, errors: asked.error };
    if (!asked.found.length) return { status: 1, errors: program === "killall" ? NONE_MATCH : "" };
    if (program !== "pgrep") {
      const errors = stop(asked.found.map((row) => row.pid), asked.signal);
      return { status: errors.length ? 1 : 0, errors: errors.join("\n") };
    }
    return { status: 0, out: asked.quiet ? "" : asked.found.map((row) => (asked.long ? `${row.pid} ${asked.full ? row.command : row.name}` : row.pid)).join(asked.between) };
  };

  const server = createServer(async (request, response) => {
    let text = "";
    for await (const chunk of request) {
      text += chunk;
      if (text.length > QUESTION_MAX) return response.destroy();
    }
    const program = request.url.slice(1);
    if (!PROCESS_PROGRAMS.includes(program)) return response.writeHead(404).end();
    try {
      const asked = new URLSearchParams(text);
      response.end(answerText(await answer(program, asked.getAll("a"), Number(asked.get("p")))));
    } catch (error) {
      response.end(answerText({ status: 1, errors: `${program}: ${error?.message ?? error}` }));
    }
  });
  server.on("error", (error) => process.stderr.write(`littlewhale-os-sandbox: the run's processes are not answered for: ${error?.message ?? error}\n`));
  server.listen(socket);
  server.unref();
  return {
    folder,
    bin,
    start,
    close() {
      server.close();
      server.closeAllConnections();
      remove();
    },
  };
}
