// The read-before-edit feature through the public API: an overwrite of an unread file, a write after a read, a new
// file, a file a shell changed or removed after the read, a continued session, the option off, and an agent's own value.
import assert from "node:assert/strict";
import { call, covers, harness, say, test, toolResults } from "../../../testing/index.mjs";

/** The features this file's harnesses mount: an end-to-end test runs exactly the features it names. */
const FEATURES = ["read-before-edit"];

/** The text of each tool result, in the order the model got them. */
const resultTexts = (h) => toolResults(h.requests().at(-1)).map((result) => result.text);

test("a write over an unread file is refused with the instruction to read it, and succeeds after a read", async (t) => {
  covers(t, "read-before-edit.requireReadBeforeEdit:on", "read-before-edit#overwrite-needs-read", "preset:littlewhale");
  const h = await harness(t, {
    features: FEATURES,
    preset: "littlewhale",
    agents: [{ tools: ["read", "write"] }],
    files: { "notes.txt": "old notes\n" },
    script: [
      call("write", { file_path: "notes.txt", content: "new notes\n" }),
      call("read", { file_path: "notes.txt" }),
      call("write", { file_path: "notes.txt", content: "new notes\n" }),
      say("Done."),
    ],
  });
  await h.send("Rewrite the notes.");
  const [refused, read, written] = resultTexts(h);
  assert.match(refused, /^Error: cannot modify ".*notes\.txt": file has not been read — read the file, then retry$/);
  assert.match(read, /old notes/);
  assert.doesNotMatch(written, /^Error/);
  assert.equal((await h.files())["notes.txt"], "new notes\n");
});

test("a write to a new path succeeds without a read", async (t) => {
  covers(t, "read-before-edit#create-without-read");
  const h = await harness(t, {
    features: FEATURES,
    agents: [{ tools: ["write"] }],
    options: { "read-before-edit": { requireReadBeforeEdit: true } },
    script: [call("write", { file_path: "fresh.txt", content: "fresh\n" }), say("Done.")],
  });
  await h.send("Create it.");
  assert.equal(h.lastToolResult().error, false, h.lastToolResult().text);
  assert.equal((await h.files())["fresh.txt"], "fresh\n");
});

test("an edit of a file a shell changed after the read is refused until the file is read again", { skip: process.platform === "win32" }, async (t) => {
  covers(t, "read-before-edit#changed-since-read");
  const h = await harness(t, {
    features: FEATURES,
    agents: [{ tools: ["read", "edit", "bash"] }],
    options: { "read-before-edit": { requireReadBeforeEdit: true } },
    files: { "app.txt": "colour = red\n" },
    script: [
      call("read", { file_path: "app.txt" }),
      call("bash", { description: "Change the file", command: "printf 'colour = red\\nsize = large\\n' > app.txt" }),
      call("edit", { file_path: "app.txt", old_string: "red", new_string: "blue" }),
      call("read", { file_path: "app.txt" }),
      call("edit", { file_path: "app.txt", old_string: "red", new_string: "blue" }),
      say("Done."),
    ],
  });
  await h.send("Make it blue.");
  const texts = resultTexts(h);
  assert.match(texts[2], /^Error: .* — re-read the file, then retry$/);
  assert.doesNotMatch(texts[4], /^Error/);
  assert.equal((await h.files())["app.txt"], "colour = blue\nsize = large\n");
});

test("a whole write of a read file a shell then removed creates it, and an edit of it afterwards succeeds", { skip: process.platform === "win32" }, async (t) => {
  covers(t, "read-before-edit#write-after-delete");
  const h = await harness(t, {
    features: FEATURES,
    agents: [{ tools: ["write", "edit", "bash"] }],
    options: { "read-before-edit": { requireReadBeforeEdit: true } },
    script: [
      call("write", { file_path: "movement.js", content: "function move() {}\n" }),
      call("bash", { description: "Show the file", command: "cat movement.js" }),
      call("bash", { description: "Remove the file", command: "rm movement.js" }),
      call("write", { file_path: "movement.js", content: "function move(step) {}\n" }),
      call("edit", { file_path: "movement.js", old_string: "step", new_string: "steps" }),
      say("Done."),
    ],
  });
  await h.send("Write the movement.");
  const failed = h.sessionEvents(h.node.session).filter((event) => event.type === "tool/result" && event.data?.message?.isError);
  assert.deepEqual(failed, [], resultTexts(h).join("\n"));
  assert.match(resultTexts(h)[3], /Created file/);
  assert.equal((await h.files())["movement.js"], "function move(steps) {}\n");
});

test("a write over a read file a shell changed since is still refused", { skip: process.platform === "win32" }, async (t) => {
  covers(t, "read-before-edit#changed-since-read");
  const h = await harness(t, {
    features: FEATURES,
    agents: [{ tools: ["read", "write", "bash"] }],
    options: { "read-before-edit": { requireReadBeforeEdit: true } },
    files: { "app.txt": "colour = red\n" },
    script: [
      call("read", { file_path: "app.txt" }),
      call("bash", { description: "Change the file", command: "printf 'colour = green\\n' > app.txt" }),
      call("write", { file_path: "app.txt", content: "colour = blue\n" }),
      say("Done."),
    ],
  });
  await h.send("Make it blue.");
  assert.match(resultTexts(h)[2], /^Error: cannot write ".*app\.txt": file changed since it was read — re-read the file, then retry$/);
  assert.equal((await h.files())["app.txt"], "colour = green\n");
});

test("an edit of a read file a shell then removed is refused with the words that it is gone and that write creates it", { skip: process.platform === "win32" }, async (t) => {
  covers(t, "read-before-edit#edit-after-delete");
  const h = await harness(t, {
    features: FEATURES,
    agents: [{ tools: ["read", "edit", "bash"] }],
    options: { "read-before-edit": { requireReadBeforeEdit: true } },
    files: { "app.txt": "colour = red\n" },
    script: [
      call("read", { file_path: "app.txt" }),
      call("bash", { description: "Remove the file", command: "rm app.txt" }),
      call("edit", { file_path: "app.txt", old_string: "red", new_string: "blue" }),
      say("Done."),
    ],
  });
  await h.send("Make it blue.");
  assert.match(resultTexts(h)[2], /^Error: cannot edit ".*app\.txt": the file no longer exists — write creates it with its whole content$/);
  assert.deepEqual(await h.files(), {});
});

test("after a session is continued, an edit of a file read before is refused", async (t) => {
  covers(t, "read-before-edit#resume-forgets");
  const h = await harness(t, {
    features: FEATURES,
    agents: [{ tools: ["read", "edit"] }],
    options: { "read-before-edit": { requireReadBeforeEdit: true } },
    files: { "plan.txt": "step one\n" },
    script: [call("read", { file_path: "plan.txt" }), say("Read it."), call("edit", { file_path: "plan.txt", old_string: "one", new_string: "two" }), say("Refused.")],
  });
  await h.send("Read the plan.");
  const session = h.node.session;
  await h.node.close();
  const again = await h.open({ session });
  await again.send({ text: "Now edit it." });
  assert.match(toolResults(h.requests().at(-1)).at(-1).text, /^Error: cannot modify ".*plan\.txt": file has not been read — read the file, then retry$/);
  assert.equal((await h.files())["plan.txt"], "step one\n");
});

test("with the option off, a write over an unread file succeeds", async (t) => {
  covers(t, "read-before-edit.requireReadBeforeEdit:off", "preset:deepseek");
  const h = await harness(t, {
    features: FEATURES,
    preset: "deepseek",
    agents: [{ tools: ["write"] }],
    files: { "notes.txt": "old\n" },
    script: [call("write", { file_path: "notes.txt", content: "new\n" }), say("Done.")],
  });
  await h.send("Overwrite it.");
  assert.equal(h.lastToolResult().error, false, h.lastToolResult().text);
  assert.equal((await h.files())["notes.txt"], "new\n");
});

test("an agent's own value overrides the harness's", async (t) => {
  covers(t, "read-before-edit.requireReadBeforeEdit:per-agent");
  const h = await harness(t, {
    features: FEATURES,
    agents: [{ tools: ["write"] }],
    options: { "read-before-edit": { requireReadBeforeEdit: false } },
    agentOptions: { lead: { "read-before-edit": { requireReadBeforeEdit: true } } },
    files: { "notes.txt": "old\n" },
    script: [call("write", { file_path: "notes.txt", content: "new\n" }), say("Refused.")],
  });
  await h.send("Overwrite it.");
  assert.match(h.lastToolResult().text, /file has not been read/);
  assert.equal((await h.files())["notes.txt"], "old\n");
});
