import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createDeparted } from "./departed.mjs";

const record = (session, name, stoppedAt) => ({ session, name, agentId: "coder", swarmId: "main", messages: [{ role: "user", content: [{ type: "text", text: "Hi." }] }], plan: [{ content: "Fix", status: "pending" }], stoppedAt });

test("a recorded agent and a handed context are files of the node's folder, read back by a node of the same id", async () => {
  const folder = await mkdtemp(join(tmpdir(), "lw-departed-"));
  const first = createDeparted(folder);
  await first.load();
  await first.save(record("session-a", "coder-1", "2026-01-01T00:00:00.000Z"));
  await first.hand("session-b", { kind: "full", from: "lead", text: "## User\nHi." });
  assert.deepEqual(JSON.parse(await readFile(join(folder, "agents", "session-a.json"), "utf8")).name, "coder-1");

  const again = createDeparted(folder);
  const pending = await again.load();
  assert.deepEqual(pending.get("session-b"), { kind: "full", from: "lead", text: "## User\nHi." });
  assert.equal(again.byName("coder-1").session, "session-a");
  assert.deepEqual(again.get("session-a").plan, [{ content: "Fix", status: "pending" }]);

  await again.taken("session-b");
  assert.deepEqual(await readdir(join(folder, "contexts")), []);
  assert.equal((await createDeparted(folder).load()).size, 0);
});

test("of two records of one name the later wins; broken files and session ids with a path are left alone", async () => {
  const folder = await mkdtemp(join(tmpdir(), "lw-departed-"));
  const departed = createDeparted(folder);
  await departed.save(record("session-old", "coder-1", "2026-01-01T00:00:00.000Z"));
  await departed.save(record("session-new", "coder-1", "2026-02-01T00:00:00.000Z"));
  await departed.save(record("../escape", "coder-2", "2026-02-01T00:00:00.000Z"));
  await writeFile(join(folder, "agents", "broken.json"), "{");
  const again = createDeparted(folder);
  await again.load();
  assert.equal(again.byName("coder-1").session, "session-new");
  assert.equal(again.byName("coder-2"), undefined);
  assert.deepEqual((await readdir(join(folder, "agents"))).sort(), ["broken.json", "session-new.json", "session-old.json"]);
});

test("a node folder without records reads as nothing", async () => {
  const departed = createDeparted(join(tmpdir(), "lw-departed-missing", String(Date.now())));
  assert.equal((await departed.load()).size, 0);
  assert.deepEqual(departed.list(), []);
});
