// The file-history-revert feature's revert through the public API: files put back as a turn found them, conflicts
// with a person's edits, a dry run, undoing a revert, the conversation branched into a new session, the busy
// refusal, and a harness that does not revert.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { call, covers, harness, lastUserText, say, test } from "../../../testing/index.mjs";

const FEATURE = "file-history-revert";

/** A harness with the feature and a lead that writes and runs commands. */
function open(t, { options = {}, ...spec }) {
  return harness(t, { features: [FEATURE], agents: [{ tools: ["write", "bash"] }], options: { [FEATURE]: options }, ...spec });
}

const read = (h, path) => readFile(join(h.folder, path), "utf8");

/** Two turns: the first writes a.txt, the second rewrites it and creates b.txt. */
const TWO_TURNS = [
  call("write", { file_path: "a.txt", content: "v1\n" }),
  say("First done."),
  call("write", { file_path: "a.txt", content: "v2\n" }),
  call("write", { file_path: "b.txt", content: "b\n" }),
  say("Second done."),
];

test("reverting to before turn 2 puts back turn 1's files and deletes what turn 2 created", async (t) => {
  covers(t, "file-history-revert#revert-before-turn", "file-history-revert.revert:on");
  const h = await open(t, { script: TWO_TURNS });
  await h.send("First.");
  await h.send("Second.");
  const report = await h.node.command("file-revert", { session: h.node.session, turn: 2 });
  assert.deepEqual({ restored: report.restored, deleted: report.deleted, recreated: report.recreated, conflicts: report.conflicts, errors: report.errors }, {
    restored: ["a.txt"],
    deleted: ["b.txt"],
    recreated: [],
    conflicts: [],
    errors: [],
  });
  assert.equal(await read(h, "a.txt"), "v1\n");
  assert.equal(existsSync(join(h.folder, "b.txt")), false);
});

test("after a revert the next message runs in a new session holding the turns before it, and the old one is unchanged", async (t) => {
  covers(t, "file-history-revert#branch-session");
  const h = await open(t, { script: [...TWO_TURNS, say("Third done.")] });
  await h.send("First.");
  await h.send("Second.");
  const old = h.node.session;
  const oldEntries = h.sessionEvents(old).length;
  const report = await h.node.command("file-revert", { session: old, turn: 2 });
  assert.equal(report.previous, old);
  assert.ok(report.session && report.session !== old);
  assert.equal(h.node.session, report.session);
  assert.deepEqual(h.eventsOf("lead-session").map((event) => [event.session, event.previous]), [[report.session, old]]);
  const answer = await h.send("Third.");
  assert.equal(answer.text, "Third done.");
  assert.equal(answer.session, report.session);
  const sent = JSON.stringify(h.requests().at(-1).body.messages);
  assert.equal(lastUserText(h.requests().at(-1)), "Third.");
  assert.match(sent, /First\./);
  assert.doesNotMatch(sent, /Second\./);
  assert.equal(h.sessionEvents(old).length, oldEntries);
  // The branch's history holds turn 1, inherited, and its own turn.
  const listed = await h.node.command("file-changes", { session: report.session });
  assert.deepEqual(listed.turns.map((turn) => turn.turn), [1]);
});

test("a file a person changed after the agents is a conflict, left alone unless forced", async (t) => {
  covers(t, "file-history-revert#user-edit-conflict");
  const h = await open(t, { script: [call("write", { file_path: "a.txt", content: "agent\n" }), say("Done.")] });
  await h.send("Write.");
  await writeFile(join(h.folder, "a.txt"), "person\n");
  const careful = await h.node.command("file-revert", { session: h.node.session, turn: 1, dryRun: true });
  assert.deepEqual(careful.conflicts, ["a.txt"]);
  assert.equal(await read(h, "a.txt"), "person\n");
  const forced = await h.node.command("file-revert", { session: h.node.session, turn: 1, force: true });
  assert.deepEqual([forced.conflicts, forced.deleted], [[], ["a.txt"]]);
  assert.equal(existsSync(join(h.folder, "a.txt")), false);
});

test("a dry run changes nothing and says what a revert would do", async (t) => {
  covers(t, "file-history-revert#dry-run");
  const h = await open(t, { script: TWO_TURNS });
  await h.send("First.");
  await h.send("Second.");
  const session = h.node.session;
  const report = await h.node.command("file-revert", { session, turn: 1, dryRun: true });
  assert.deepEqual([report.id, report.dryRun, report.session, report.deleted], [null, true, null, ["a.txt", "b.txt"]]);
  assert.equal(await read(h, "a.txt"), "v2\n");
  assert.equal(await read(h, "b.txt"), "b\n");
  assert.equal(h.node.session, session);
});

test("a revert is recorded, and undoing it puts the files back as they were", async (t) => {
  covers(t, "file-history-revert#revert-undone");
  const h = await open(t, { script: TWO_TURNS });
  await h.send("First.");
  await h.send("Second.");
  const old = h.node.session;
  const report = await h.node.command("file-revert", { session: old, turn: 2 });
  assert.match(report.id, /^revert-/);
  const listed = await h.node.command("file-changes", { session: old });
  assert.deepEqual(listed.reverts.map((revert) => [revert.id, revert.files]), [[report.id, ["a.txt", "b.txt"]]]);
  const undone = await h.node.command("file-revert", { undo: report.id });
  assert.deepEqual([undone.restored, undone.recreated, undone.session], [["a.txt"], ["b.txt"], null]);
  assert.equal(await read(h, "a.txt"), "v2\n");
  assert.equal(await read(h, "b.txt"), "b\n");
});

test("a revert asked for while a tool call runs is refused as busy", async (t) => {
  covers(t, "file-history-revert#busy-refused");
  const h = await open(t, {
    files: { "a.txt": "start\n" },
    script: [
      call("write", { file_path: "a.txt", content: "first\n" }),
      say("One."),
      call("bash", { command: "while [ ! -f go ]; do sleep 0.05; done; echo late > late.txt", description: "Wait" }),
      say("Two."),
    ],
  });
  await h.send("First.");
  const second = h.send("Second.");
  await h.seen("session", (event) => event.event.type === "tool/call" && event.session === h.node.session && JSON.stringify(event.event.data).includes("late.txt"));
  await assert.rejects(h.node.command("file-revert", { session: h.node.session, turn: 1 }), /cannot be reverted while an agent works/);
  await writeFile(join(h.folder, "go"), "");
  await second;
  assert.equal(await read(h, "a.txt"), "first\n");
});

test("a harness that does not revert refuses the revert and still lists the changes", async (t) => {
  covers(t, "file-history-revert.revert:off");
  const h = await open(t, { options: { revert: false }, script: [call("write", { file_path: "a.txt", content: "a\n" }), say("Done.")] });
  await h.send("Write.");
  await assert.rejects(h.node.command("file-revert", { session: h.node.session, turn: 1 }), /does not revert files/);
  assert.equal((await h.node.command("file-changes", { session: h.node.session })).turns.length, 1);
  assert.equal(await read(h, "a.txt"), "a\n");
});
