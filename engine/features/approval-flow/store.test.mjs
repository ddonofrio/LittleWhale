import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { approvalFiles, openStore, parseApprovals } from "./store.mjs";

async function home(t) {
  const folder = await mkdtemp(join(tmpdir(), "lw-approvals-"));
  t.after(() => rm(folder, { recursive: true, force: true }));
  return folder;
}

test("each environment folder has its own file in the engine's home, and the engine one file", () => {
  const a = approvalFiles("/home", "/work/a");
  const b = approvalFiles("/home", "/work/b");
  assert.notEqual(a.environment, b.environment);
  assert.equal(a.engine, "/home/approvals/engine.json");
  assert.match(a.environment, /^\/home\/approvals\/environments\/[0-9a-f]{32}\.json$/);
});

test("a file in another shape has no rules", () => {
  assert.deepEqual(parseApprovals("nope"), []);
  assert.deepEqual(parseApprovals(JSON.stringify({ version: 2, rules: [] })), []);
  assert.deepEqual(parseApprovals(JSON.stringify({ version: 1, rules: [{ permission: "bash", pattern: "ls" }, { permission: 3 }] })), [{ permission: "bash", pattern: "ls" }]);
});

test("a turn's approvals hold for its session until the turn ends", async (t) => {
  const store = await openStore(approvalFiles(await home(t), "/work/a"));
  await store.save("turn", "s1", [{ permission: "bash", pattern: "ls" }]);
  assert.deepEqual(store.rulesFor("s1"), [{ permission: "bash", pattern: "ls" }]);
  assert.deepEqual(store.rulesFor("s2"), []);
  store.endTurn("s1");
  assert.deepEqual(store.rulesFor("s1"), []);
});

test("an environment's and the engine's approvals are written to their files and read by the next store", async (t) => {
  const files = approvalFiles(await home(t), "/work/a");
  const first = await openStore(files);
  await first.save("environment", "s1", [{ permission: "bash", pattern: "npm test" }]);
  await first.save("engine", "s1", [{ permission: "edit", pattern: "*" }]);
  await first.save("environment", "s1", [{ permission: "bash", pattern: "npm test" }]);
  assert.deepEqual(JSON.parse(await readFile(files.environment, "utf8")).rules, [{ permission: "bash", pattern: "npm test" }]);
  const second = await openStore(files);
  assert.deepEqual(second.rulesFor("other"), [{ permission: "edit", pattern: "*" }, { permission: "bash", pattern: "npm test" }]);
  const elsewhere = await openStore(approvalFiles(files.engine.replace(/approvals\/engine\.json$/, ""), "/work/b"));
  assert.deepEqual(elsewhere.rulesFor("x"), [{ permission: "edit", pattern: "*" }]);
});
