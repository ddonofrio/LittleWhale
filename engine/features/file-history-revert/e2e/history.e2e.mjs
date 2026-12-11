// The file-history-revert feature's history through the public API: what each kind of history records, the size
// limit, the files the engine keeps for itself, a subagent's changes, changes made outside the agents, and a formatter's
// rewrite with the edit-feedback feature.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { onPath } from "../../../host/programs.mjs";
import { call, covers, harness, say, test } from "../../../testing/index.mjs";

const FEATURE = "file-history-revert";

/** A harness with the feature and a lead that writes, edits, and runs commands. */
function open(t, { options = {}, features = [FEATURE], ...spec }) {
  return harness(t, { features, agents: [{ tools: ["write", "edit", "bash"] }], options: { [FEATURE]: options }, ...spec });
}

/** The changes of the lead's session. */
const changes = (h) => h.node.command("file-changes", { session: h.node.session });

/** A turn's files as `[path, status, added, removed]`. */
const filesOf = (turn) => turn.files.map((file) => [file.path, file.status, file.added, file.removed]);

test("a turn that edits a.txt and creates b.txt lists both with their line counts and diffs", async (t) => {
  covers(t, "file-history-revert#turn-record", "file-history-revert.fileHistory:call-history");
  const h = await open(t, {
    options: { fileHistory: "call-history" },
    files: { "a.txt": "one\ntwo\nthree\n" },
    script: [call("edit", { file_path: "a.txt", old_string: "two", new_string: "2" }), call("write", { file_path: "b.txt", content: "new\nfile\n" }), say("Done.")],
  });
  await h.send("Change the files.");
  const listed = await changes(h);
  assert.equal(listed.mode, "call-history");
  assert.equal(listed.turns.length, 1);
  assert.equal(listed.turns[0].turn, 1);
  assert.deepEqual(filesOf(listed.turns[0]), [["a.txt", "modified", 1, 1], ["b.txt", "added", 2, 0]]);
  assert.deepEqual(listed.turns[0].files[0].agents, ["lead"]);
  const diff = await h.node.command("file-diff", { session: h.node.session, turn: 1, path: "a.txt" });
  assert.equal(diff.files[0].diff, "--- a/a.txt\n+++ b/a.txt\n@@ -1,3 +1,3 @@\n one\n-two\n+2\n three\n");
});

test("a file larger than the limit is listed as untracked, without a diff", async (t) => {
  covers(t, "file-history-revert#over-size-untracked", "file-history-revert.historyMaxFileBytes:min");
  const h = await open(t, {
    options: { historyMaxFileBytes: 1024 },
    script: [call("write", { file_path: "big.txt", content: "x".repeat(2000) }), call("write", { file_path: "small.txt", content: "ok\n" }), say("Done.")],
  });
  await h.send("Write.");
  const [turn] = (await changes(h)).turns;
  assert.deepEqual(filesOf(turn), [["big.txt", "untracked", null, null], ["small.txt", "added", 1, 0]]);
  const diff = await h.node.command("file-diff", { session: h.node.session, turn: 1, path: "big.txt" });
  assert.equal(diff.files[0].diff, null);
});

test("a file under a typical limit keeps its content", async (t) => {
  covers(t, "file-history-revert.historyMaxFileBytes:typical");
  const h = await open(t, { options: { historyMaxFileBytes: 4096 }, script: [call("write", { file_path: "mid.txt", content: `${"y".repeat(3000)}\n` }), say("Done.")] });
  await h.send("Write.");
  assert.deepEqual(filesOf((await changes(h)).turns[0]), [["mid.txt", "added", 1, 0]]);
});

test("the largest limit is accepted and files are recorded under it", async (t) => {
  covers(t, "file-history-revert.historyMaxFileBytes:max");
  const h = await open(t, { options: { historyMaxFileBytes: 64 * 1024 * 1024 }, script: [call("write", { file_path: "a.txt", content: "a\n" }), say("Done.")] });
  await h.send("Write.");
  assert.deepEqual(filesOf((await changes(h)).turns[0]), [["a.txt", "added", 1, 0]]);
});

test("with history off nothing is recorded and the commands are not offered", async (t) => {
  covers(t, "file-history-revert.fileHistory:off");
  const h = await open(t, { options: { fileHistory: "off" }, script: [call("write", { file_path: "a.txt", content: "a\n" }), say("Done.")] });
  await h.send("Write.");
  await assert.rejects(changes(h), /No feature of this node offers the command "file-changes"/);
  assert.equal(existsSync(join(h.home, "file-history")), false);
});

test("per turn without git, only the file tools' changes are listed", async (t) => {
  covers(t, "file-history-revert#turn-summary-no-git", "file-history-revert.fileHistory:turn-summary");
  const h = await open(t, {
    options: { fileHistory: "turn-summary" },
    script: [call("bash", { command: "echo shell > s.txt", description: "Write with the shell" }), call("write", { file_path: "w.txt", content: "tool\n" }), say("Done.")],
  });
  await h.send("Write both.");
  assert.equal(existsSync(join(h.folder, "s.txt")), true);
  assert.deepEqual(filesOf((await changes(h)).turns[0]), [["w.txt", "added", 1, 0]]);
});

test("per step, a shell command's changes and a file tool's are both listed", async (t) => {
  covers(t, "file-history-revert.fileHistory:step-snapshots");
  const h = await open(t, {
    options: { fileHistory: "step-snapshots" },
    script: [call("bash", { command: "echo shell > s.txt", description: "Write with the shell" }), call("write", { file_path: "w.txt", content: "tool\n" }), say("Done.")],
  });
  await h.send("Write both.");
  const [turn] = (await changes(h)).turns;
  assert.deepEqual(filesOf(turn), [["s.txt", "added", 1, 0], ["w.txt", "added", 1, 0]]);
  assert.deepEqual(turn.files[0].agents, ["lead"]);
});

test("the files the engine keeps under .littlewhale/ are never listed", async (t) => {
  covers(t, "file-history-revert#engine-files-skipped");
  const h = await open(t, {
    script: [call("bash", { command: "mkdir -p .littlewhale/tool-output && echo saved > .littlewhale/tool-output/x.txt && echo kept > kept.txt", description: "Write" }), say("Done.")],
  });
  await h.send("Write.");
  assert.equal(existsSync(join(h.folder, ".littlewhale/tool-output/x.txt")), true);
  assert.deepEqual(filesOf((await changes(h)).turns[0]), [["kept.txt", "added", 1, 0]]);
});

test("a subagent's changes are listed under its root session's turn, naming its agent", async (t) => {
  covers(t, "file-history-revert#subagent-attributed");
  const h = await harness(t, {
    features: [FEATURE, "agent-definition", "subagents", "agent-messaging"],
    agents: [{ tools: ["subagent", "write"] }, { id: "coder", tools: ["write"] }],
    swarm: { subagents: { enabled: true, agentIds: ["coder"], parallel: 1, serial: 4, stopOthers: false } },
    script: {
      lead: [call("write", { file_path: "lead.txt", content: "lead\n" }), call("subagent", { description: "write", prompt: "Write c.txt.", agent: "coder" }), say("Done.")],
      coder: [call("write", { file_path: "c.txt", content: "coder\n" }), say("Written.")],
    },
  });
  await h.send("Get c.txt written.");
  const [turn] = (await changes(h)).turns;
  assert.equal(turn.turn, 1);
  assert.deepEqual(turn.files.map((file) => [file.path, file.agents]), [["c.txt", ["coder"]], ["lead.txt", ["lead"]]]);
});

test("a change made outside the agents' calls is listed as external, not as a turn's", async (t) => {
  covers(t, "file-history-revert#external-flagged");
  const h = await open(t, { script: [call("write", { file_path: "a.txt", content: "a\n" }), say("One."), call("write", { file_path: "b.txt", content: "b\n" }), say("Two.")] });
  await h.send("First.");
  await writeFile(join(h.folder, "e.txt"), "by hand\n");
  await h.send("Second.");
  const listed = await changes(h);
  assert.deepEqual(listed.turns.map((turn) => [turn.turn, turn.files.map((file) => file.path)]), [[1, ["a.txt"]], [2, ["b.txt"]]]);
  assert.deepEqual(listed.external.flatMap((record) => record.files), [{ path: "e.txt", status: "added" }]);
});

test("with edit-feedback, a formatter's rewrite after a write is recorded as the write's change", async (t) => {
  const format = fileURLToPath(new URL("../../edit-feedback/e2e/fake-format.mjs", import.meta.url));
  const h = await harness(t, {
    features: [FEATURE, "edit-feedback"],
    agents: [{ tools: ["write"] }],
    options: {
      "edit-feedback": { diagnosticsAfterEdit: false, formatAfterEdit: "custom", formatters: [{ name: "tidy", command: [process.execPath, format, "tidy", "$FILE"], extensions: [".wl"], env: [] }] },
    },
    script: [call("write", { file_path: "a.wl", content: "x   \n" }), say("Done."), call("write", { file_path: "b.txt", content: "b\n" }), say("Done.")],
  });
  await h.send("Write.");
  await h.send("Write again.");
  const listed = await changes(h);
  assert.deepEqual(listed.external, []);
  const diff = await h.node.command("file-diff", { session: h.node.session, turn: 1, path: "a.wl" });
  assert.equal(diff.files[0].diff, "--- /dev/null\n+++ b/a.wl\n@@ -0,0 +1,2 @@\n+x\n+# formatted by tidy\n");
});

test("per turn in a git checkout, a shell command's changes are listed too, and ignored files are not", { skip: !onPath("git") && "git is not installed" }, async (t) => {
  covers(t, "file-history-revert.fileHistory:turn-summary");
  const h = await open(t, {
    options: { fileHistory: "turn-summary" },
    files: { ".gitignore": "build/\n" },
    script: [call("bash", { command: "mkdir -p build && echo x > build/out.txt && echo shell > s.txt", description: "Write with the shell" }), say("Done.")],
  });
  execFileSync("git", ["init", "-q", h.folder]);
  await h.send("Write.");
  assert.deepEqual(filesOf((await changes(h)).turns[0]), [["s.txt", "added", 1, 0]]);
});
