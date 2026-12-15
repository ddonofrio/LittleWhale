import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createStore } from "./store.mjs";

async function folder(t) {
  const path = await mkdtemp(join(tmpdir(), "lw-swarm-memory-"));
  t.after(() => rm(path, { recursive: true, force: true }));
  return path;
}

test("a swarm with no file has an empty memory", async (t) => {
  const store = createStore(await folder(t));
  assert.deepEqual(await store.read("main"), { version: 0, entries: {}, changes: [] });
});

test("changes are written whole to the swarm's file and read back", async (t) => {
  const path = await folder(t);
  const store = createStore(path);
  assert.equal((await store.change("main", "color", "teal", "lead")).ok, true);
  assert.deepEqual((await store.read("main")).entries, { color: "teal" });
  assert.deepEqual(JSON.parse(await readFile(join(path, "main.json"), "utf8")).entries, { color: "teal" });
  assert.deepEqual(await readdir(path), ["main.json"]);
});

test("changes made at once to one swarm's file all land, in order", async (t) => {
  const store = createStore(await folder(t));
  await Promise.all(Array.from({ length: 20 }, (_, n) => store.change("main", `k${n}`, String(n), "lead")));
  const memory = await store.read("main");
  assert.equal(memory.version, 20);
  assert.equal(Object.keys(memory.entries).length, 20);
});

test("a refused change leaves the file as it was", async (t) => {
  const path = await folder(t);
  const store = createStore(path);
  const result = await store.change("main", " ", "x", "lead");
  assert.deepEqual(result, { ok: false, message: "The key is empty." });
  assert.equal((await store.read("main")).version, 0);
  assert.deepEqual(await readdir(path), []);
});

test("removing a key the memory does not hold succeeds and writes nothing", async (t) => {
  const path = await folder(t);
  const store = createStore(path);
  const result = await store.change("main", "gone", null, "lead");
  assert.deepEqual(result, { ok: true, unchanged: true, memory: { version: 0, entries: {}, changes: [] } });
  assert.deepEqual(await readdir(path), []);
});

test("a file that is not JSON reads as an empty memory", async (t) => {
  const path = await folder(t);
  await writeFile(join(path, "main.json"), "not json");
  assert.deepEqual((await createStore(path).read("main")).entries, {});
});
