import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { SPILL_MAX_BYTES } from "./rules.mjs";
import { moveShellSpills, saveResult } from "./spill.mjs";

async function folder(t) {
  const root = await mkdtemp(join(tmpdir(), "lw-spill-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}

test("a result is saved under the agent's folder, by call, without replacing an earlier file", async (t) => {
  const environment = await folder(t);
  const first = await saveResult({ environment, agentId: "lead", callId: "c1", text: "one" });
  const second = await saveResult({ environment, agentId: "lead", callId: "c1", text: "two" });
  assert.deepEqual(first, { path: ".littlewhale/tool-output/lead/c1.txt", complete: true });
  assert.equal(second.path, ".littlewhale/tool-output/lead/c1-2.txt");
  assert.equal(await readFile(join(environment, first.path), "utf8"), "one");
});

test("past 8 MiB only the start of a result is saved", async (t) => {
  const environment = await folder(t);
  const saved = await saveResult({ environment, agentId: "lead", callId: "big", text: "a".repeat(SPILL_MAX_BYTES + 10) });
  assert.equal(saved.complete, false);
  assert.equal((await readFile(join(environment, saved.path))).length, SPILL_MAX_BYTES);
});

test("a shell's saved stream outside the environment is copied in and renamed", async (t) => {
  const environment = await folder(t);
  const outside = await folder(t);
  await writeFile(join(outside, "out.txt"), "full");
  const text = `tail\n[output truncated; full output: ${join(outside, "out.txt")}]`;
  const moved = await moveShellSpills({ environment, agentId: "lead", callId: "c9", text });
  assert.equal(moved, "tail\n[output truncated; full output: .littlewhale/tool-output/lead/c9-stream-1.txt]");
  assert.equal(await readFile(join(environment, ".littlewhale/tool-output/lead/c9-stream-1.txt"), "utf8"), "full");
});

test("a saved stream that cannot be copied keeps its path", async (t) => {
  const environment = await folder(t);
  const text = "x\n[output truncated; full output: /nonexistent/lw/out.txt]";
  assert.equal(await moveShellSpills({ environment, agentId: "lead", callId: "c", text }), text);
});
