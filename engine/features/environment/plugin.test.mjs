import assert from "node:assert/strict";
import { mkdtemp, mkdir, realpath, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { resolveLinks } from "./plugin.mjs";

test("resolveLinks resolves the deepest part that exists and keeps the rest as written", async (t) => {
  const root = await realpath(await mkdtemp(join(tmpdir(), "lw-links-")));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, "target"));
  await symlink(join(root, "target"), join(root, "link"));
  assert.equal(resolveLinks(join(root, "link", "missing", "file.txt")), join(root, "target", "missing", "file.txt"));
  assert.equal(resolveLinks(join(root, "plain.txt")), join(root, "plain.txt"));
});
