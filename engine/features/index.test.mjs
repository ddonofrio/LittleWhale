import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { loadFeatures } from "./index.mjs";
import { loadFamilies } from "../tools/index.mjs";

/** A temporary folder holding one folder per entry of `files`: `{ "<id>/<file>": text }`. */
async function folders(t, files) {
  const root = await mkdtemp(join(tmpdir(), "lw-registry-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  for (const [path, text] of Object.entries(files)) {
    await mkdir(join(root, path, ".."), { recursive: true });
    await writeFile(join(root, path), text);
  }
  return pathToFileURL(`${root}/`);
}

test("a listed feature without a folder is skipped", async (t) => {
  const base = await folders(t, { "present/feature.mjs": 'export default { id: "present" };' });
  const loaded = await loadFeatures(["absent", "present"], base);
  assert.deepEqual(loaded.map((feature) => feature.id), ["present"]);
});

test("features load in the order they are listed", async (t) => {
  const base = await folders(t, { "b/feature.mjs": 'export default { id: "b" };', "a/feature.mjs": 'export default { id: "a" };' });
  assert.deepEqual((await loadFeatures(["b", "a"], base)).map((feature) => feature.id), ["b", "a"]);
});

test("a feature whose module fails to load is an error naming it", async (t) => {
  const base = await folders(t, { "broken/feature.mjs": "export default {" });
  await assert.rejects(loadFeatures(["broken"], base), /The feature "broken" could not be loaded/);
});

test("a feature folder without its module is an error naming it", async (t) => {
  const base = await folders(t, { "empty/README.md": "" });
  await assert.rejects(loadFeatures(["empty"], base), /The feature "empty" could not be loaded/);
});

test("a feature that declares another id is an error naming both", async (t) => {
  const base = await folders(t, { "one/feature.mjs": 'export default { id: "two" };' });
  await assert.rejects(loadFeatures(["one"], base), /declares the id "two"; its folder says "one"/);
});

test("a family that declares another id is an error naming both", async (t) => {
  const base = await folders(t, { "files/family.mjs": 'export default { id: "shell" };' });
  await assert.rejects(loadFamilies(["files"], base), /declares the id "shell"; its folder says "files"/);
});

test("a listed family without a folder is skipped", async (t) => {
  const base = await folders(t, { "files/family.mjs": 'export default { id: "files" };' });
  assert.deepEqual((await loadFamilies(["shell", "files"], base)).map((family) => family.id), ["files"]);
});
