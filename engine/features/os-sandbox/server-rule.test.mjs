import assert from "node:assert/strict";
import { test } from "node:test";
import { launchMembers, liveLaunches, ownedPorts, parseLsofListeners, parseNetstatListeners, parseProcNetTcp, parseProcStat, parsePs, secondsOf } from "./server-rule.mjs";

const NOW = 1_000_000;
const row = (pid, ppid, pgid, age = 5) => ({ pid, ppid, pgid, startedAt: NOW - age * 1000 });
const launch = (pid, age = 5) => ({ pid, at: NOW - age * 1000 });

test("a process of a launch's group is the launch's, though its shell is gone and it has no parent left", () => {
  assert.deepEqual([...launchMembers([row(1, 0, 1), row(200, 1, 100), row(300, 1, 300)], [launch(100)])], [200]);
});

test("a process that left the launch's group is still the launch's while its parent chain leads to it", () => {
  assert.deepEqual([...launchMembers([row(100, 50, 100), row(101, 100, 101), row(102, 101, 102)], [launch(100)])], [100, 101, 102]);
});

test("the process that launches the commands, and what else it started, are not a launch's", () => {
  assert.deepEqual([...launchMembers([row(50, 1, 50), row(60, 50, 50), row(100, 50, 100)], [launch(100)])], [100]);
});

test("a launch whose number now belongs to a process started long after it is forgotten", () => {
  const table = [row(100, 1, 100, 5), row(101, 100, 100, 4)];
  assert.deepEqual(liveLaunches(table, [launch(100, 3600)]), []);
  assert.deepEqual([...launchMembers(table, [launch(100, 3600)])], []);
});

test("a launch with no process left is not live", () => {
  assert.deepEqual(liveLaunches([row(1, 0, 1)], [launch(100)]), []);
});

test("a loop in the process table ends", () => {
  assert.deepEqual([...launchMembers([row(5, 6, 5), row(6, 5, 6)], [launch(100)])], []);
});

test("a port is the run's only when every socket listening on it is", () => {
  const ours = [{ port: 5173, socket: "a" }, { port: 5173, socket: "b" }, { port: 4747, socket: "c" }];
  const every = [5173, 5173, 4747, 4747, 8123];
  assert.deepEqual([...ownedPorts(ours, every)], [5173], "4747 has a second listener, someone else's");
});

test("one socket several of the run's processes share counts once", () => {
  assert.deepEqual([...ownedPorts([{ port: 80, socket: "a" }, { port: 80, socket: "a" }], [80, 80])], []);
});

test("a port the system's list does not show is not the run's", () => {
  assert.deepEqual([...ownedPorts([{ port: 80, socket: "a" }], [])], []);
});

test("ps's elapsed time is read in each of its forms", () => {
  assert.deepEqual(["00:07", "03:11:07", "2-01:00:00", "?"].map(secondsOf), [7, 11467, 176400, null]);
  assert.deepEqual(parsePs("  1     0     1 04:00\n 77 1 70 00:05\nnoise\n", NOW), [row(1, 0, 1, 240), row(77, 1, 70, 5)]);
});

test("lsof's and netstat's listeners are read, IPv6 included", () => {
  assert.deepEqual(parseLsofListeners("p681\nf9\nd0xbc\nn*:49152\nf10\nd0xba\nn[::1]:5000\np707\nf3\nd0x1\nn127.0.0.1:80\n"), [{ port: 49152, socket: "0xbc" }, { port: 5000, socket: "0xba" }, { port: 80, socket: "0x1" }]);
  const netstat = "Active Internet connections (including servers)\nProto Recv-Q Send-Q  Local Address  Foreign Address  (state)\ntcp4 0 0 127.0.0.1.8123 *.* LISTEN\ntcp46 0 0 *.5000 *.* LISTEN\ntcp6 0 0 ::1.80 *.* LISTEN\ntcp4 0 0 10.0.0.2.500 1.1.1.1.443 ESTABLISHED\n";
  assert.deepEqual(parseNetstatListeners(netstat), [8123, 5000, 80]);
});

test("Linux's process and socket tables are read", () => {
  assert.deepEqual(parseProcStat("42 (a (b) c) S 7 40 40 0 -1 4194560 1 0 0 0 1 2 0 0 20 0 1 0 1500 9 9", NOW, 100), { pid: 42, ppid: 7, pgid: 40, startedAt: NOW - 85_000 });
  assert.equal(parseProcStat("gone", NOW, 100), null);
  const text = "  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode\n   0: 0100007F:1435 00000000:0000 0A 00000000:00000000 00:00000000 00000000  1000        0 9911 1\n   1: 0100007F:1435 0100007F:9999 01 00000000:00000000 00:00000000 00000000  1000        0 9912 1\n";
  assert.deepEqual(parseProcNetTcp(text), [{ port: 5173, socket: "9911" }]);
});
