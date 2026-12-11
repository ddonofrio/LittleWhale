// The files family through the public API, on the scripted model: each tool's classes, and the tool surface that
// offers an agent exactly the tools it was given.
import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { call, covers, harness, say, test, toolNames, toolResults } from "../../../testing/index.mjs";

/** A one-pixel PNG. */
const PIXEL = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");

test("an agent with read and write is offered exactly those; write creates a file, and an edit call is an unknown tool", async (t) => {
  covers(t, "tool.write:valid");
  const h = await harness(t, {
    agents: [{ tools: ["read", "write"] }],
    files: { "keep.txt": "unchanged" },
    script: [
      call("write", { file_path: "notes/new.txt", content: "Fresh content." }),
      call("edit", { file_path: "keep.txt", old_string: "unchanged", new_string: "changed" }),
      say("Done."),
    ],
  });
  await h.send("Write a note.");
  const [first, second, third] = h.requests();
  assert.deepEqual(toolNames(first).sort(), ["read", "write"]);
  assert.deepEqual(await h.files(), { "keep.txt": "unchanged", "notes/new.txt": "Fresh content." });
  assert.match(toolResults(second).at(-1).text, /Created file/);
  const unknown = toolResults(third).at(-1).text;
  assert.match(unknown, /edit/);
  assert.match(unknown, /unknown|not found|not available|no tool/i);
});

test("a read returns the file's lines", async (t) => {
  covers(t, "tool.read:valid");
  const h = await harness(t, { agents: [{ tools: ["read"] }], files: { "poem.txt": "first line\nsecond line\n" }, script: [call("read", { file_path: "poem.txt" }), say("Read.")] });
  await h.send("Read the poem.");
  const result = h.lastToolResult();
  assert.equal(result.error, false);
  assert.match(result.text, /first line/);
  assert.match(result.text, /second line/);
});

test("a read of a missing file is reported as an error", async (t) => {
  covers(t, "tool.read:failure");
  const h = await harness(t, { agents: [{ tools: ["read"] }], script: [call("read", { file_path: "missing.txt" }), say("It is missing.")] });
  await h.send("Read missing.txt.");
  const result = h.lastToolResult();
  assert.equal(result.error, true);
  assert.match(result.text, /missing\.txt/);
});

test("a read outside the environment is refused by the environment rule", async (t) => {
  covers(t, "tool.read:boundary");
  const h = await harness(t, { features: ["environment"], agents: [{ tools: ["read"] }], script: [call("read", { file_path: "/etc/hosts" }), say("Refused.")] });
  await h.send("Read /etc/hosts.");
  const result = h.lastToolResult();
  assert.equal(result.error, true);
  assert.match(result.text, /read was refused: \/etc\/hosts is outside this agent.s folder/);
});

test("a write outside the environment is refused and writes nothing", async (t) => {
  covers(t, "tool.write:boundary");
  const h = await harness(t, { features: ["environment"], agents: [{ tools: ["write"] }], script: [call("write", { file_path: "../escaped.txt", content: "no" }), say("Refused.")] });
  await h.send("Write outside.");
  assert.match(h.lastToolResult().text, /write was refused: .*escaped\.txt is outside this agent.s folder/);
  assert.deepEqual(await h.files(), {});
});

test("read_image returns an image the model can see", async (t) => {
  covers(t, "tool.read_image:valid");
  const h = await harness(t, { agents: [{ tools: ["read_image"], input: ["text", "image"] }], script: [call("read_image", { file_path: "pixel.png" }), say("A pixel.")] });
  await writeFile(join(h.folder, "pixel.png"), PIXEL);
  await h.send("Look at pixel.png.");
  const result = h.lastToolResult();
  assert.equal(result.error, false, result.text);
  const content = result.data.message.content;
  assert.ok(content.some((part) => part.type === "image" || /image/i.test(part.text ?? "")), JSON.stringify(content).slice(0, 300));
});

test("read_image of a file that is not an image is reported as an error", async (t) => {
  covers(t, "tool.read_image:failure");
  const h = await harness(t, { agents: [{ tools: ["read_image"] }], files: { "notes.txt": "words" }, script: [call("read_image", { file_path: "notes.txt" }), say("Not an image.")] });
  await h.send("Look at notes.txt.");
  assert.equal(h.lastToolResult().error, true);
});

test("an edit replaces text in a file", async (t) => {
  covers(t, "tool.edit:valid");
  const h = await harness(t, { agents: [{ tools: ["read", "edit"] }], files: { "a.txt": "hello world" }, script: [call("read", { file_path: "a.txt" }), call("edit", { file_path: "a.txt", old_string: "world", new_string: "there" }), say("Edited.")] });
  await h.send("Edit a.txt.");
  assert.equal(h.lastToolResult().error, false, h.lastToolResult().text);
  assert.deepEqual(await h.files(), { "a.txt": "hello there" });
});

test("apply_patch adds and updates files", async (t) => {
  covers(t, "tool.apply_patch:valid");
  const patch = ["*** Begin Patch", "*** Add File: added.txt", "+new file", "*** Update File: a.txt", "@@", "-old line", "+new line", "*** End Patch"].join("\n");
  const h = await harness(t, { agents: [{ tools: ["apply_patch"] }], files: { "a.txt": "old line\n" }, script: [call("apply_patch", { input: patch }), say("Patched.")] });
  await h.send("Patch.");
  assert.equal(h.lastToolResult().error, false, h.lastToolResult().text);
  assert.deepEqual(await h.files(), { "a.txt": "new line\n", "added.txt": "new file\n" });
});

test("glob lists the files matching a pattern", async (t) => {
  covers(t, "tool.glob:valid");
  const h = await harness(t, { agents: [{ tools: ["glob"] }], files: { "src/a.js": "", "src/b.js": "", "README.md": "" }, script: [call("glob", { pattern: "**/*.js" }), say("Found.")] });
  await h.send("Find the scripts.");
  const { text } = h.lastToolResult();
  assert.match(text, /a\.js/);
  assert.match(text, /b\.js/);
  assert.doesNotMatch(text, /README/);
});

test("grep finds the files containing a pattern", async (t) => {
  covers(t, "tool.grep:valid");
  const h = await harness(t, { agents: [{ tools: ["grep"] }], files: { "a.txt": "needle here", "b.txt": "nothing" }, script: [call("grep", { pattern: "needle" }), say("Found.")] });
  await h.send("Find the needle.");
  const { text } = h.lastToolResult();
  assert.match(text, /a\.txt/);
  assert.doesNotMatch(text, /b\.txt/);
});
