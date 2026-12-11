import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { test } from "node:test";
import { startKernel } from "./kernel.mjs";
import { jupyterPython } from "./plugin.mjs";

/** A stand-in kernel host in Node that speaks kernel.py's protocol: it echoes each cell's code as stdout. */
const ECHO = `
process.stdout.write(JSON.stringify({ ready: true, language: "python" }) + "\\n");
let count = 0;
require("node:readline").createInterface({ input: process.stdin }).on("line", (line) => {
  const request = JSON.parse(line);
  if (request.code === "hang") return;
  if (request.code === "die") process.exit(3);
  count += 1;
  process.stdout.write(JSON.stringify({ id: request.id, status: "ok", execution_count: count, messages: [{ msg_type: "stream", content: { name: "stdout", text: request.code } }] }) + "\\n");
});`;

const host = (source, extra = {}) => startKernel({ argv: [process.execPath, "-e", source], cwd: tmpdir(), ...extra });

test("a kernel host runs cells one at a time and counts them", async (t) => {
  const kernel = host(ECHO);
  t.after(() => kernel.close());
  assert.deepEqual(await kernel.ready, { language: "python" });
  const [a, b] = await Promise.all([kernel.run("one"), kernel.run("two")]);
  assert.deepEqual([a.execution_count, a.messages[0].content.text], [1, "one"]);
  assert.deepEqual([b.execution_count, b.messages[0].content.text], [2, "two"]);
});

test("a host that cannot start its kernel says why", async () => {
  const kernel = host(`process.stdout.write(JSON.stringify({ ready: false, error: "ModuleNotFoundError: No module named 'ipykernel'" }) + "\\n");`);
  await assert.rejects(kernel.ready, { kind: "no-kernel", message: "ModuleNotFoundError: No module named 'ipykernel'" });
});

test("a host that never answers is given up on after its start time", async () => {
  const kernel = host("setInterval(() => {}, 1000);", { startTimeoutMs: 300 });
  await assert.rejects(kernel.ready, { kind: "start-timeout" });
});

test("a cell past its time is stopped and the host ended", async () => {
  const kernel = host(ECHO);
  await kernel.ready;
  await assert.rejects(kernel.run("hang", { timeoutMs: 200 }), { kind: "run-timeout" });
  await new Promise((resolve) => setImmediate(resolve));
  await assert.rejects(kernel.run("after"), { kind: "died" });
});

test("a host that ends while it runs a cell is reported as died", async () => {
  const kernel = host(ECHO);
  await kernel.ready;
  await assert.rejects(kernel.run("die"), { kind: "died" });
  assert.equal(kernel.alive(), false);
});

test("a cancelled run is stopped", async () => {
  const kernel = host(ECHO);
  await kernel.ready;
  const controller = new AbortController();
  const pending = kernel.run("hang", { signal: controller.signal });
  controller.abort();
  await assert.rejects(pending, { kind: "cancelled" });
});

test("Jupyter's Python is the interpreter its script names", () => {
  assert.equal(jupyterPython(null), "python3");
  assert.equal(jupyterPython("/x/jupyter", () => "#!/opt/venv/bin/python3.12\nimport sys"), "/opt/venv/bin/python3.12");
  assert.equal(jupyterPython("/x/jupyter", () => "#!/usr/bin/env python3\n"), "python3");
  assert.equal(jupyterPython("/x/jupyter", () => "#!/bin/sh\nexec python"), "python3");
  assert.equal(jupyterPython("/x/jupyter", () => { throw new Error("gone"); }), "python3");
});
