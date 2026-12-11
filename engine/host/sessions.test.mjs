import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { zstdCompressSync } from "node:zlib";
import { createSessionStore, logText, parseLog, zstdFrames } from "./sessions.mjs";

const header = (id, extra = {}) => ({ type: "session", version: 4, id, createdAt: 1, cwd: "/work", isSeeded: false, delegationDepth: 0, ...extra });
const line = (value) => `${JSON.stringify(value)}\n`;

/** A compressed log as the runtime writes it: the header in one frame, then one frame per batch. */
const compressedLog = (head, ...batches) => Buffer.concat([zstdCompressSync(Buffer.from(line(head))), ...batches.map((batch) => zstdCompressSync(Buffer.from(batch.map(line).join(""))))]);

test("the frames of a log are found, and a frame cut short ends them", () => {
  const bytes = compressedLog(header("s"), [{ type: "turn/start", seq: 0, time: 1, data: { turn: 1 } }], [{ type: "turn/end", seq: 1, time: 2, data: {} }]);
  const frames = zstdFrames(bytes);
  assert.equal(frames.length, 3);
  assert.equal(frames.at(-1).end, bytes.length);
  assert.equal(zstdFrames(bytes.subarray(0, bytes.length - 3)).length, 2);
});

test("a log cut in its last frame keeps its complete frames", () => {
  const bytes = compressedLog(header("s"), [{ type: "turn/start", seq: 0, time: 1, data: { turn: 1 } }], [{ type: "turn/end", seq: 1, time: 2, data: {} }]);
  const log = parseLog(logText(bytes.subarray(0, bytes.length - 3), true));
  assert.equal(log.header.id, "s");
  assert.deepEqual(log.events.map((event) => event.type), ["turn/start"]);
});

test("a log without a header is none, and a line cut short is left out", () => {
  assert.equal(parseLog(line({ type: "turn/start" })), null);
  assert.deepEqual(parseLog(`${line(header("s"))}{"type":"tu`).events, []);
});

test("the store lists every readable session with its folder and time, and removes a folder under its root", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "lw-sessions-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, "--work--", "s1"), { recursive: true });
  await mkdir(join(root, "--work--", "s2"), { recursive: true });
  await mkdir(join(root, "--work--", "broken"), { recursive: true });
  await writeFile(join(root, "--work--", "s1", "session.v4.jsonl.zstd"), compressedLog(header("s1"), [{ type: "session/title", seq: 0, time: 1, data: { title: "One" } }]));
  await writeFile(join(root, "--work--", "s2", "session.v4.jsonl"), `${line(header("s2", { parentSession: "s1" }))}`);
  await writeFile(join(root, "--work--", "broken", "session.v4.jsonl"), "not a log");
  const store = createSessionStore({ root });
  const all = await store.all();
  assert.deepEqual(all.map((entry) => entry.header.id).sort(), ["s1", "s2"]);
  assert.equal(all.find((entry) => entry.header.id === "s1").events[0].data.title, "One");
  assert.ok(all.every((entry) => entry.updatedAt > 0));
  await store.remove([all.find((entry) => entry.header.id === "s2").dir]);
  assert.deepEqual((await readdir(join(root, "--work--"))).sort(), ["broken", "s1"]);
  await assert.rejects(store.remove(["/etc"]), /not a session folder/);
});
