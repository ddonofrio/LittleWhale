// The servers of a node's launches with real processes of this machine, no runtime and no sandbox: a launch's mark,
// a server it leaves behind, and one it did not start.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readdirSync, realpathSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { launchArgv } from "./launch.mjs";
import { createServers } from "./servers.mjs";

const POSIX = { skip: ["darwin", "linux"].includes(process.platform) ? false : "servers are told on macOS and Linux only" };

/** Listens on a free port, or on the one given, and prints it. */
const LISTEN = `const s = require("node:net").createServer().listen(Number(process.argv[1] ?? 0), process.argv[2] ?? "127.0.0.1", () => console.log(s.address().port));`;

function folders(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "lw-servers-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

/** Launch a command as the launcher does: marked, in a process group of its own; its first line of output. */
async function launch(t, servers, command, ...args) {
  const [program, ...rest] = launchArgv({ argv: ["-c", command, "sh", process.execPath, ...args], env: null, prelude: null, runner: { program: "/bin/sh", args: [] }, mark: servers.mark() });
  const child = spawn(program, rest, { detached: true, stdio: ["ignore", "pipe", "inherit"] });
  t.after(() => {
    try {
      process.kill(-child.pid, "SIGKILL");
    } catch {
      // It ended.
    }
  });
  const [line] = await once(child.stdout, "data");
  return { child, port: Number(line) };
}

test("a server a launch left behind is the run's, and no longer once it ends", POSIX, async (t) => {
  const root = folders(t);
  const servers = createServers({ environment: join(root, "env"), base: root });
  assert.deepEqual([...(await servers.ports())], [], "nothing was launched yet");
  const { child, port } = await launch(t, servers, '"$1" -e "$2" & sleep 0.1', LISTEN);
  if (child.exitCode === null) await once(child, "exit");
  assert.deepEqual([...(await servers.ports())], [port]);
  process.kill(-child.pid, "SIGKILL");
  while ((await servers.ports()).size);
  servers.mark();
  assert.deepEqual(readdirSync(join(root, readdirSync(root)[0])), [], "its mark is forgotten");
});

test("a server of this process, which launches the commands, is not the run's, even on a port a launch also listens on", POSIX, async (t) => {
  const root = folders(t);
  const servers = createServers({ environment: join(root, "env"), base: root });
  const own = createServer().listen(0, "127.0.0.1");
  await once(own, "listening");
  t.after(() => own.close());
  const { port } = await launch(t, servers, '"$1" -e "$2"', LISTEN);
  assert.deepEqual([...(await servers.ports())], [port]);
  // Another address of the same port: a connection to 127.0.0.1 reaches this process, not the launch's.
  const shared = await launch(t, servers, '"$1" -e "$2" "$3" ::1', LISTEN, String(own.address().port));
  assert.equal(shared.port, own.address().port);
  assert.deepEqual([...(await servers.ports())], [port]);
});

test("where the commands could write a mark of their own, none is left and no port is the run's", async (t) => {
  const root = folders(t);
  const servers = createServers({ environment: root, base: root });
  assert.equal(servers.mark(), null);
  assert.deepEqual([...(await servers.ports())], []);
});

test("questions asked while the tables are read share one later reading", async (t) => {
  const root = folders(t);
  let readings = 0;
  const reader = { processes: async () => [{ pid: 1, ppid: 0, pgid: 1, startedAt: 0 }, { pid: process.pid, ppid: 1, pgid: process.pid, startedAt: 0 }], listeners: async () => ({ ours: [{ port: 80 + ++readings, socket: "a" }], every: [81, 82] }) };
  const servers = createServers({ environment: join(root, "env"), base: root, reader });
  const { child } = await launch(t, servers, "echo 1; sleep 5");
  reader.processes = async () => [{ pid: child.pid, ppid: 1, pgid: child.pid, startedAt: 0 }];
  const answers = await Promise.all([servers.ports(), servers.ports(), servers.ports()]);
  assert.deepEqual(answers.map((ports) => [...ports]), [[81], [82], [82]]);
});
