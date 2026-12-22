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

/**
 * Read a file of one line of 50,000 characters, between two short ones, and return the result's text.
 * @param {import("node:test").TestContext} t
 * @param {string[]} tools  the agent's
 */
async function readLongLine(t, tools) {
  const long = "0123456789".repeat(5000);
  const h = await harness(t, { agents: [{ tools }], files: { "data.json": `first\n${long}\nlast\n` }, script: [call("read", { file_path: "data.json" }), say("Read.")] });
  await h.send("Read the data.");
  const result = h.lastToolResult();
  assert.equal(result.error, false, result.text);
  assert.match(result.text, /^1: first$/m);
  assert.match(result.text, /^3: last$/m);
  assert.doesNotMatch(result.text, /line truncated/);
  return { line: /^2: (.*)$/m.exec(result.text)[1], start: long.slice(0, 2000) };
}

test("a read of a very long line shows its beginning, how long it is, and that grep shows the text around a match", async (t) => {
  covers(t, "tool.read:long-line");
  const { line, start } = await readLongLine(t, ["read", "grep"]);
  assert.equal(line, `${start} [...] [the first 2000 of this line's 50000 characters; grep with a pattern shows the text around each match in it]`);
});

test("a read of a very long line does not name grep to an agent that lacks it", async (t) => {
  covers(t, "tool.read:long-line");
  const { line, start } = await readLongLine(t, ["read", "glob"]);
  assert.equal(line, `${start} [...] [the first 2000 of this line's 50000 characters]`);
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

test("glob in a folder with no file matching its pattern answers that no file was found, not an error", async (t) => {
  covers(t, "tool.glob:empty");
  const h = await harness(t, { agents: [{ tools: ["glob"] }], files: { "AGENTS.md": "rules" }, script: [call("glob", { pattern: "**/*.js" }), say("None.")] });
  await h.send("Find the scripts.");
  const result = h.lastToolResult();
  assert.equal(result.error, false, result.text);
  assert.equal(result.text, "No files found");
});

/**
 * Run one grep call in a fresh folder and return its result.
 * @param {import("node:test").TestContext} t
 * @param {Record<string, string>} files
 * @param {object} args
 */
async function grepIn(t, files, args) {
  const h = await harness(t, { agents: [{ tools: ["grep"] }], files, script: [call("grep", args), say("Searched.")] });
  await h.send("Search.");
  return h.lastToolResult();
}

test("grep with a filter no file matches answers that no file matches it, not an error", async (t) => {
  covers(t, "tool.grep:empty");
  const result = await grepIn(t, { "AGENTS.md": "rules", "DEVELOPMENT.md": "how" }, { pattern: "3D|3d|3-d", include: "*.{html,js,ts}" });
  assert.equal(result.error, false, result.text);
  assert.equal(result.text, 'No file in the folder matches the filter "*.{html,js,ts}", so nothing was searched (hidden and git-ignored files are skipped).');
});

test("grep with a filter no file under its path matches names the path", async (t) => {
  covers(t, "tool.grep:empty");
  const result = await grepIn(t, { "src/notes.md": "3d", "page.html": "3d" }, { pattern: "3d", include: "*.html", path: "src" });
  assert.equal(result.error, false, result.text);
  assert.equal(result.text, 'No file in src matches the filter "*.html", so nothing was searched (hidden and git-ignored files are skipped).');
});

test("grep in an empty folder answers that there is no file to search, not an error", async (t) => {
  covers(t, "tool.grep:empty");
  const result = await grepIn(t, {}, { pattern: "anything" });
  assert.equal(result.error, false, result.text);
  assert.equal(result.text, "There is no file to search in the folder (hidden and git-ignored files are skipped).");
});

test("grep whose pattern matches nothing in files that exist answers no matches", async (t) => {
  covers(t, "tool.grep:empty");
  const result = await grepIn(t, { "a.js": "nothing here" }, { pattern: "needle", include: "*.js" });
  assert.equal(result.error, false, result.text);
  assert.equal(result.text, "No matches found");
});

test("grep with a pattern ripgrep cannot compile is a failure that gives the reason", async (t) => {
  covers(t, "tool.grep:failure");
  const result = await grepIn(t, { "a.js": "x" }, { pattern: "x[" });
  assert.equal(result.error, true);
  assert.match(result.text, /grep pattern rejected by ripgrep: .*regex parse error/s);
});

test("grep in a path that does not exist is a failure that names it", async (t) => {
  covers(t, "tool.grep:failure");
  const result = await grepIn(t, { "a.js": "x" }, { pattern: "x", include: "*.js", path: "missing" });
  assert.equal(result.error, true);
  assert.match(result.text, /grep search failed \(exit 2\): rg: missing: .*No such file or directory/);
});

test("grep in a file of one very long line shows the text around each match, and leaves short lines as they are", async (t) => {
  covers(t, "tool.grep:long-line");
  const records = Array.from({ length: 5000 }, (_, id) => ({ id, name: [40, 2500, 4900].includes(id) ? `Elm (${id})` : "Oak" }));
  const files = { "data.json": JSON.stringify(records), "notes.txt": "An Elm (short) line" };
  const { text, error } = await grepIn(t, files, { pattern: "Elm \\((?P<id>\\w+)\\)" });
  assert.equal(error, false);
  assert.match(text, /^Found 2 matches\n/);
  const line = /^Line 1: (\[a line .*)$/m.exec(text)[1];
  assert.ok(line.startsWith(`[a line of ${files["data.json"].length} characters, cut to the text around its 3 matches] [...] `), line.slice(0, 200));
  for (const id of [40, 2500, 4900]) assert.ok(line.includes(`{"id":${id},"name":"Elm (${id})"},{"id":${id + 1},"name":"Oak"}`), `the match in record ${id}, with what is around it`);
  assert.ok(Buffer.byteLength(line) <= 2000, "within what the tool shows of a line");
  assert.doesNotMatch(text, /line truncated/);
  assert.match(text, /^Line 1: An Elm \(short\) line$/m);
});

test("grep finds the files containing a pattern", async (t) => {
  covers(t, "tool.grep:valid");
  const h = await harness(t, { agents: [{ tools: ["grep"] }], files: { "a.txt": "needle here", "b.txt": "nothing" }, script: [call("grep", { pattern: "needle" }), say("Found.")] });
  await h.send("Find the needle.");
  const { text } = h.lastToolResult();
  assert.match(text, /a\.txt/);
  assert.doesNotMatch(text, /b\.txt/);
});
