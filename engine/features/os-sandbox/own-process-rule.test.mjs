import assert from "node:assert/strict";
import { test } from "node:test";
import { findOwn, killRequest, lineage, notOwnText, psRequest, signalOf } from "./own-process-rule.mjs";
import { answerText, bashStart, mktempProgram, processProgram } from "./stand-ins.mjs";

const COLUMNS = "user,pid,%cpu,%mem,vsz,rss,tt,state,start,time,command";
const row = (pid, name, command, more = {}) => ({ pid, ppid: 1, pgid: pid, startedAt: pid, name, command, ...more });
const OWN = [row(10, "bash", "bash -c npm run dev"), row(11, "node", "node vite --port 5173", { ppid: 10, pgid: 10 }), row(20, "Python", "python3 -m http.server 8000")];

test("ps keeps how to show the processes and drops how to choose them, as people type it", () => {
  assert.deepEqual(psRequest(["aux"]), { args: ["-o", COLUMNS], pids: null, header: true });
  assert.deepEqual(psRequest(["-aux"]).args, ["-o", COLUMNS]);
  assert.deepEqual(psRequest(["-ef"]).args, ["-f"]);
  assert.deepEqual(psRequest([]).args, []);
  assert.deepEqual(psRequest(["-u", "diego", "-o", "pid"]).args, ["-o", "pid"], "-u names a user");
  assert.deepEqual(psRequest(["axo", "pid,command"]).args, ["-o", "pid,command"]);
  assert.deepEqual(psRequest(["-p", "11,20", "-o", "pid=,etime="]), { args: ["-o", "pid=,etime="], pids: [11, 20], header: true });
  assert.deepEqual(psRequest(["-p11"]).pids, [11]);
  assert.deepEqual(psRequest(["11"]).pids, [11]);
});

test("ps takes what Linux's ps is asked with", () => {
  assert.deepEqual(psRequest(["-eo", "pid,cmd", "--sort=-%cpu", "--no-headers"]), { args: ["-o", "pid,command", "-r"], pids: null, header: false });
  assert.deepEqual(psRequest(["aux", "--sort=-rss"]).args.at(-1), "-m");
  assert.match(psRequest(["--ppid", "4"]).error, /^ps: --ppid is not available here/);
  assert.equal(psRequest(["-Z"]).error, "ps: illegal option -- Z");
});

test("pgrep and pkill find by name or whole command among the run's processes, and never the one that asks", () => {
  const pids = (...input) => findOwn(...input).found.map(({ pid }) => pid);
  assert.deepEqual(pids("pgrep", ["node"], OWN), [11]);
  assert.deepEqual(pids("pgrep", ["-f", "vite|http.server"], OWN), [11, 20]);
  assert.deepEqual(pids("pgrep", ["-f", "npm|vite"], OWN, new Set([10])), [11]);
  assert.deepEqual(pids("pgrep", ["-a", "-f", "npm|vite"], OWN, new Set([10])), [10, 11]);
  assert.deepEqual(pids("pgrep", ["-P", "10"], OWN), [11]);
  assert.deepEqual(pids("pgrep", ["-n", "-f", "."], OWN), [20]);
  assert.deepEqual(pids("killall", ["nod"], OWN), [], "killall takes whole names");
  assert.equal(findOwn("pkill", ["-9", "node"], OWN).signal, 9);
  assert.equal(findOwn("pkill", ["-TERM", "-f", "vite"], OWN).signal, 15);
  assert.match(findOwn("pkill", [], OWN).error, /name what to look for/);
  assert.match(findOwn("pgrep", ["("], OWN).error, /not a regular expression/);
  assert.deepEqual([...lineage(11, OWN)], [11, 10]);
});

test("kill stops the run's processes and groups, and says of another that it is not the run's and what to do", () => {
  const kill = (...words) => killRequest(words, OWN, (number) => number === 999);
  assert.deepEqual(kill("11"), { signal: 15, pids: [11], errors: [], foreign: false });
  assert.deepEqual(kill("-9", "11", "20").pids, [11, 20]);
  assert.deepEqual(kill("-s", "INT", "20"), { signal: 2, pids: [20], errors: [], foreign: false });
  assert.deepEqual(kill("--", "-10").pids, [10, 11], "a group");
  assert.deepEqual(kill("999"), { signal: 15, pids: [], errors: ["kill: 999 is not a process of this run; only those can be stopped here. If it holds a port you need, use another port."], foreign: true });
  assert.equal(kill("999").errors[0], notOwnText(999));
  assert.deepEqual(kill("12").errors, ["kill: 12: No such process"]);
  assert.match(kill("-NOPE", "11").error, /no such signal/);
  assert.match(kill().error, /by its number/);
  assert.equal(signalOf("-0"), 0);
  assert.equal(signalOf("SIGKILL"), 9);
});

test("the programs quote their paths, and an answer carries the status, the text, and the errors apart", () => {
  assert.match(processProgram("ps", "/T/it's/s"), /--unix-socket '\/T\/it'\\''s\/s'/);
  assert.match(bashStart("/T/bin"), /'\/T\/bin\/kill' "\$@"/);
  assert.match(mktempProgram(), /exec \/usr\/bin\/mktemp -p "\$TMPDIR" "\$@"/);
  assert.equal(answerText({ status: 1, out: "a\n", errors: "b\n" }), "1\n:a\x1eb");
});
