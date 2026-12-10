import assert from "node:assert/strict";
import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { onPath } from "./programs.mjs";

test("a program is found in a PATH folder only when it is an executable file", { skip: process.platform === "win32" }, async (t) => {
  const folder = await mkdtemp(join(tmpdir(), "lw-programs-"));
  t.after(() => rm(folder, { recursive: true, force: true }));
  await writeFile(join(folder, "tool"), "#!/bin/sh\n");
  await writeFile(join(folder, "plain"), "text");
  await chmod(join(folder, "tool"), 0o755);
  const env = { PATH: `/nonexistent-lw${process.platform === "win32" ? ";" : ":"}${folder}` };
  assert.equal(onPath("tool", env, "linux"), true);
  assert.equal(onPath("plain", env, "linux"), false);
  assert.equal(onPath("missing", env, "linux"), false);
  assert.equal(onPath(join(folder, "tool"), {}, "linux"), true);
});
