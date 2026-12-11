import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { snapshotFiles } from "./python-files.mjs";
import { findProgram } from "./python-plugin.mjs";
import { runProcess } from "./python-run.mjs";
import {
  CANCELLED_TEXT, codingAllowed, createdFiles, MAX_REPORTED_FILES, NO_OUTPUT_TEXT, omittedText, outputCollector, packagesEnv, pythonDescription, resultOf, SCRATCH_PREFIX, timedOutText,
} from "./python.mjs";

test("a coding line that names UTF-8, or none at all, lets the code run as written", () => {
  assert.equal(codingAllowed("print(1)"), true);
  assert.equal(codingAllowed("# -*- coding: utf-8 -*-\nprint('é')"), true);
  assert.equal(codingAllowed("#!/usr/bin/env python\n# coding=utf8\nprint('é')"), true);
});

test("a coding line that would decode the file differently is refused, an ASCII-compatible one on ASCII code is not", () => {
  assert.equal(codingAllowed("# coding: utf_7\nprint('+AGEAYgBj-')"), false);
  assert.equal(codingAllowed("# coding: latin-1\nprint('é')"), false);
  assert.equal(codingAllowed("# coding: latin-1\nprint('e')"), true);
  // Only the first two lines count, and the second only after a blank or comment line.
  assert.equal(codingAllowed("x = 1\n# coding: utf_7\n"), true);
  assert.equal(codingAllowed("\n# coding: utf_7\n"), false);
});

test("a session's packages folder is where pip installs and on the import path, without the user site once it exists", () => {
  assert.deepEqual(packagesEnv("/env/.littlewhale/python-packages/s1", false), { PIP_TARGET: "/env/.littlewhale/python-packages/s1", PYTHONPATH: "/env/.littlewhale/python-packages/s1" });
  assert.equal(packagesEnv("/p", true).PYTHONNOUSERSITE, "1");
});

test("a run's result is its output, led by the exit code when it failed, or (no output)", () => {
  assert.deepEqual(resultOf({ output: "hi\n", exitCode: 0 }), { text: "hi\n", error: false });
  assert.deepEqual(resultOf({ output: "Traceback\n", exitCode: 1 }), { text: "Exit code 1:\nTraceback\n", error: false });
  assert.deepEqual(resultOf({ output: "", exitCode: 0 }), { text: NO_OUTPUT_TEXT, error: false });
  assert.deepEqual(resultOf({ output: "", exitCode: 3 }), { text: "Exit code 3:\n", error: false });
  assert.deepEqual(resultOf({ output: "x", exitCode: null, signal: "SIGKILL" }), { text: "Exit code 137:\nx", error: false });
});

test("a run past its time-out keeps what it printed before the time-out line; a cancelled run says so", () => {
  assert.deepEqual(resultOf({ output: "partial", exitCode: null, timedOut: true, timeoutSeconds: 5 }), { text: `partial\n${timedOutText(5)}`, error: true });
  assert.equal(timedOutText(5), "Execution timed out after 5 seconds.");
  assert.deepEqual(resultOf({ output: "", exitCode: null, timedOut: true, timeoutSeconds: 5 }), { text: timedOutText(5), error: true });
  assert.deepEqual(resultOf({ output: "x", exitCode: null, cancelled: true }), { text: CANCELLED_TEXT, error: true });
});

test("past its head, output keeps only its tail, and says how much was left out", () => {
  const collector = outputCollector({ head: 5, tail: 4 });
  collector.add("abcdefg\n");
  collector.add("hij\nklm");
  assert.equal(collector.text(), `abcde\n${omittedText(6, 1)}\n\nklm`);
  const small = outputCollector({ head: 50, tail: 4 });
  small.add("short");
  assert.equal(small.text(), "short");
});

test("the files a run created or changed are reported, at most 25, without its scratch script", () => {
  const before = new Map([["a.txt", [1, 1]], ["same.txt", [1, 2]]]);
  const after = new Map([["a.txt", [2, 1]], ["same.txt", [1, 2]], ["plot.png", [5, 9]], [`${SCRATCH_PREFIX}ab.py`, [3, 3]]]);
  assert.deepEqual(createdFiles(before, after, `${SCRATCH_PREFIX}ab.py`), { files: [{ path: "a.txt", size: 1 }, { path: "plot.png", size: 9 }], images: ["plot.png"] });
  const many = new Map(Array.from({ length: 30 }, (_, at) => [`f${String(at).padStart(2, "0")}.txt`, [1, 1]]));
  assert.equal(createdFiles(new Map(), many).files.length, MAX_REPORTED_FILES);
});

test("the snapshot walks regular files and skips dot folders, dependency folders, virtual environments, and deep files", (t) => {
  const root = mkdtempSync(join(tmpdir(), "lw-python-snap-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const path of ["top.txt", "a/b.txt", "a/b/c/d.txt", "a/b/c/e/f.txt", ".littlewhale/x.txt", "node_modules/m.js", "venv/lib.py"]) {
    mkdirSync(join(root, path, ".."), { recursive: true });
    writeFileSync(join(root, path), "x");
  }
  writeFileSync(join(root, "venv/pyvenv.cfg"), "home = /usr");
  utimesSync(join(root, "top.txt"), 1000, 1000);
  const files = snapshotFiles(root);
  assert.deepEqual([...files.keys()].sort(), ["a/b.txt", "a/b/c/d.txt", "top.txt"]);
  assert.deepEqual(files.get("top.txt"), [1_000_000, 1]);
});

test("the description is Studio's sandboxed text for the platform", () => {
  const markdown = readFileSync(new URL("../../../prompts/vendor/unsloth-studio/tools/python.md", import.meta.url), "utf8");
  assert.match(pythonDescription(markdown, "darwin"), /^Execute Python code in a sandbox and return stdout\/stderr\. Read and write files using relative paths/);
  assert.match(pythonDescription(markdown, "win32"), /^Execute Python code in a sandbox and return stdout\/stderr\. You are on Windows/);
  assert.doesNotMatch(pythonDescription(markdown, "linux"), /## /);
});

const python = findProgram(["python3", "python"]);
const skip = !python && "no Python on this machine";

test("a process's stdout and stderr are collected together, with its exit code", { skip }, async () => {
  const run = await runProcess({ argv: [python, "-u", "-c", "import sys; print('out'); print('err', file=sys.stderr); sys.exit(2)"], cwd: tmpdir(), timeoutMs: 30_000 });
  assert.equal(run.exitCode, 2);
  assert.match(run.output, /out/);
  assert.match(run.output, /err/);
  assert.equal(run.timedOut, false);
});

test("a process past its time-out is killed with what it printed kept", { skip }, async () => {
  const run = await runProcess({ argv: [python, "-u", "-c", "import time; print('started'); time.sleep(30)"], cwd: tmpdir(), timeoutMs: 1000 });
  assert.equal(run.timedOut, true);
  assert.match(run.output, /started/);
  assert.match(resultOf({ ...run, timeoutSeconds: 1 }).text, /started\n\nExecution timed out after 1 seconds\.$/);
});

test("a cancelled process is killed and reported cancelled", { skip }, async () => {
  const controller = new AbortController();
  const pending = runProcess({ argv: [python, "-u", "-c", "import time; print('go', flush=True); time.sleep(30)"], cwd: tmpdir(), timeoutMs: 30_000, signal: controller.signal });
  controller.abort();
  const run = await pending;
  assert.equal(run.cancelled, true);
});
