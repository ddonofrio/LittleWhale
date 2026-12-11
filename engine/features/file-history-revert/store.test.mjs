import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { onPath } from "../../host/programs.mjs";
import { openStore, storeFolder } from "./store.mjs";

/** An environment and a store folder, removed when the test ends. */
async function folders(t) {
  const environment = await realpath(await mkdtemp(join(tmpdir(), "lw-fh-env-")));
  const home = await mkdtemp(join(tmpdir(), "lw-fh-store-"));
  t.after(() => Promise.all([rm(environment, { recursive: true, force: true }), rm(home, { recursive: true, force: true })]));
  return { environment, folder: storeFolder(home, environment) };
}

test("each environment has its own store folder", () => {
  assert.notEqual(storeFolder("/h", "/a"), storeFolder("/h", "/b"));
  assert.match(storeFolder("/h", "/a"), /^\/h\/[0-9a-f]{16}$/);
});

test("the first sync is where history starts, and later ones return what changed", async (t) => {
  const { environment, folder } = await folders(t);
  await writeFile(join(environment, "a.txt"), "one\n");
  const store = await openStore({ folder, environment, maxFileBytes: 1024 });
  assert.deepEqual(await store.sync(), []);
  await writeFile(join(environment, "a.txt"), "two\n");
  await writeFile(join(environment, "b.txt"), "new\n");
  const changes = await store.sync();
  assert.deepEqual(changes.map((change) => [change.path, change.before.kind, change.after.kind]), [["a.txt", "blob", "blob"], ["b.txt", "absent", "blob"]]);
  assert.equal(await store.text(changes[0].before), "one\n");
  assert.equal(await store.text(changes[0].after), "two\n");
});

test("a file over the size limit is untracked, without its content", async (t) => {
  const { environment, folder } = await folders(t);
  const store = await openStore({ folder, environment, maxFileBytes: 8 });
  await store.sync();
  await writeFile(join(environment, "big.txt"), "more than eight bytes");
  const [change] = await store.sync();
  assert.deepEqual(change.after, { kind: "untracked", blob: null, mode: change.after.mode });
  assert.equal(await store.text(change.after), null);
});

test("the engine's own folder is never followed, and a known file inside a dot folder is", async (t) => {
  const { environment, folder } = await folders(t);
  const store = await openStore({ folder, environment, maxFileBytes: 1024 });
  await store.sync();
  await mkdir(join(environment, ".littlewhale/tool-output"), { recursive: true });
  await writeFile(join(environment, ".littlewhale/tool-output/x.txt"), "saved");
  await mkdir(join(environment, ".github"), { recursive: true });
  await writeFile(join(environment, ".github/ci.yml"), "on: push\n");
  assert.deepEqual(await store.sync(), []);
  assert.deepEqual((await store.sync({ extra: [".github/ci.yml", ".littlewhale/tool-output/x.txt"] })).map((change) => change.path), [".github/ci.yml"]);
  await writeFile(join(environment, ".github/ci.yml"), "on: pull_request\n");
  assert.deepEqual((await store.sync()).map((change) => change.path), [".github/ci.yml"]);
});

test("a sync limited to named paths looks only at them", async (t) => {
  const { environment, folder } = await folders(t);
  const store = await openStore({ folder, environment, maxFileBytes: 1024 });
  await store.sync();
  await writeFile(join(environment, "a.txt"), "a");
  await writeFile(join(environment, "b.txt"), "b");
  assert.deepEqual((await store.sync({ paths: ["a.txt"] })).map((change) => change.path), ["a.txt"]);
});

test("records, branches, and the state outlive the store that wrote them", async (t) => {
  const { environment, folder } = await folders(t);
  const store = await openStore({ folder, environment, maxFileBytes: 1024, now: () => new Date(0) });
  await store.sync();
  await writeFile(join(environment, "a.txt"), "a");
  const record = await store.record({ kind: "call", chat: "s", turn: 1, session: "s", agent: "lead" }, await store.sync());
  assert.equal(record.id, 1);
  assert.equal(await store.record({ kind: "call", chat: "s", turn: 1 }, []), null);
  await store.addBranch("b", "s", 2);
  const again = await openStore({ folder, environment, maxFileBytes: 1024 });
  assert.deepEqual(again.records().map((item) => [item.id, item.at, item.files[0].path]), [[1, "1970-01-01T00:00:00.000Z", "a.txt"]]);
  assert.deepEqual(again.branches(), { b: { parent: "s", before: 2 } });
  assert.equal(again.baselined, true);
  assert.deepEqual(await again.sync(), []);
});

test("putting a file back writes its content, recreates its folder, or removes it", async (t) => {
  const { environment, folder } = await folders(t);
  const store = await openStore({ folder, environment, maxFileBytes: 1024 });
  await store.sync();
  await mkdir(join(environment, "sub"));
  await writeFile(join(environment, "sub/a.txt"), "first");
  const [created] = await store.sync();
  await rm(join(environment, "sub"), { recursive: true });
  await store.put("sub/a.txt", created.after);
  assert.equal(await readFile(join(environment, "sub/a.txt"), "utf8"), "first");
  await store.put("sub/a.txt", created.before);
  await assert.rejects(readFile(join(environment, "sub/a.txt")));
});

test("a file is not put back through a link that leads out of the environment", async (t) => {
  const { environment, folder } = await folders(t);
  const away = await mkdtemp(join(tmpdir(), "lw-fh-away-"));
  t.after(() => rm(away, { recursive: true, force: true }));
  const store = await openStore({ folder, environment, maxFileBytes: 1024 });
  await store.sync();
  await writeFile(join(environment, "a.txt"), "x");
  const [change] = await store.sync();
  await symlink(away, join(environment, "out"));
  await assert.rejects(store.put("out/a.txt", change.after), /outside the environment/);
});

test("in a git checkout, files git ignores are not followed", { skip: !onPath("git") && "git is not installed" }, async (t) => {
  const { environment, folder } = await folders(t);
  execFileSync("git", ["init", "-q", environment]);
  await writeFile(join(environment, ".gitignore"), "build/\n");
  const store = await openStore({ folder, environment, maxFileBytes: 1024 });
  await store.sync();
  assert.equal(store.git, true);
  await mkdir(join(environment, "build"));
  await writeFile(join(environment, "build/out.js"), "x");
  await writeFile(join(environment, "kept.txt"), "y");
  assert.deepEqual((await store.sync()).map((change) => change.path), ["kept.txt"]);
});
