// The files family's `glob` and the `.littlewhale` folder, through the public API on the scripted model: what
// LittleWhale keeps inside an agent's folder (a home and a temp for the processes the agent starts, its own records)
// is not the project's, so a listing is the one the call would give if that folder were not there.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { call, covers, harness, say, test } from "../../../testing/index.mjs";

/** A time before the plumbing's, for the project's files, so the plumbing is the freshest in the folder. */
const OLD = new Date("2020-01-01T00:00:00Z");

/** A time before the project's, for plumbing an earlier run left, which the tool's modification-time order puts first. */
const OLDER = new Date("2019-01-01T00:00:00Z");

/**
 * Run one glob call in a fresh folder holding the project's files, older, and the plumbing's, newer, and return its
 * result.
 * @param {import("node:test").TestContext} t
 * @param {string[]} project  the project's files
 * @param {string[]} plumbing  the files LittleWhale's processes left inside the folder
 * @param {object} args  the call's arguments
 * @param {Date} [plumbingTime]  the plumbing's modification time; now when not given
 */
async function globIn(t, project, plumbing, args, plumbingTime) {
  const h = await harness(t, { agents: [{ tools: ["glob"] }], script: [call("glob", args), say("Listed.")] });
  for (const [index, path] of project.entries()) {
    const file = join(h.folder, path);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, "project");
    const time = new Date(OLD.getTime() + index * 1000);
    await utimes(file, time, time);
  }
  for (const path of plumbing) {
    const file = join(h.folder, path);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, "plumbing");
    if (plumbingTime) await utimes(file, plumbingTime, plumbingTime);
  }
  await h.send("List the files.");
  return h.lastToolResult();
}

/** The files a test run and npm leave in an agent's private home and temp. */
const PLUMBING = [
  ".littlewhale/home/.npm/_update-notifier-last-checked",
  ".littlewhale/home/.npm/_logs/2026-12-17T10_00_00_000Z-debug-0.log",
  ".littlewhale/tmp/node-compile-cache/v24-arm64/ff438ea0",
  ".littlewhale/tmp/node-compile-cache/v24-arm64/0a1b2c3d",
];

const PROJECT = ["AGENTS.md", "src/movement.js", "test/movement.test.js", ".gitignore"];

test("glob of every file lists the project's files and nothing of the .littlewhale folder", async (t) => {
  covers(t, "tool.glob:engine-folder");
  const result = await globIn(t, PROJECT, PLUMBING, { pattern: "*" });
  assert.equal(result.error, false, result.text);
  assert.deepEqual(result.text.split("\n"), PROJECT);
});

test("glob whose only matches are in the .littlewhale folder answers that no file was found", async (t) => {
  covers(t, "tool.glob:engine-folder");
  const result = await globIn(t, PROJECT, PLUMBING, { pattern: "**/*.log" });
  assert.equal(result.error, false, result.text);
  assert.equal(result.text, "No files found");
});

test("glob in a path inside the .littlewhale folder lists nothing of it", async (t) => {
  covers(t, "tool.glob:engine-folder");
  const result = await globIn(t, PROJECT, PLUMBING, { pattern: "*", path: ".littlewhale/tmp" });
  assert.equal(result.error, false, result.text);
  assert.equal(result.text, "No files found");
});

test("glob leaves out a .littlewhale folder under a subfolder too", async (t) => {
  covers(t, "tool.glob:engine-folder");
  const result = await globIn(t, ["src/a.js", "src/b.js"], ["src/.littlewhale/tmp/c.js", "src/lib/.littlewhale/home/d.js"], { pattern: "**/*.js" });
  assert.equal(result.error, false, result.text);
  assert.deepEqual(result.text.split("\n"), ["src/a.js", "src/b.js"]);
});

test("glob lists every project file when more than the cap of files sit in the .littlewhale folder", async (t) => {
  covers(t, "tool.glob:engine-folder");
  const plumbing = Array.from({ length: 150 }, (_, index) => `.littlewhale/tmp/node-compile-cache/v24/${String(index).padStart(3, "0")}`);
  for (const time of [undefined, OLDER]) {
    const result = await globIn(t, PROJECT, plumbing, { pattern: "*" }, time);
    assert.equal(result.error, false, result.text);
    assert.deepEqual(result.text.split("\n"), PROJECT);
  }
});

test("glob counts its cap over the project's files only", async (t) => {
  covers(t, "tool.glob:engine-folder");
  const project = Array.from({ length: 120 }, (_, index) => `src/file-${String(index).padStart(3, "0")}.js`);
  const plumbing = Array.from({ length: 150 }, (_, index) => `.littlewhale/tmp/cache/${String(index).padStart(3, "0")}.js`);
  const result = await globIn(t, project, plumbing, { pattern: "**/*.js" }, OLDER);
  assert.equal(result.error, false, result.text);
  const [list, footer] = result.text.split("\n\n");
  assert.deepEqual(list.split("\n"), project.slice(0, 100));
  assert.match(footer, /^\(Showing 100 of 120 paths\. /);
});

test("glob in a folder with no .littlewhale folder gives the tool's own listing", async (t) => {
  covers(t, "tool.glob:engine-folder");
  const result = await globIn(t, PROJECT, [], { pattern: "*" });
  assert.equal(result.error, false, result.text);
  assert.deepEqual(result.text.split("\n"), PROJECT);
});

test("glob of a folder outside the agent's, kept under LittleWhale's own home, lists its files and leaves out only the .littlewhale folder inside it", async (t) => {
  covers(t, "tool.glob:engine-folder");
  const home = await mkdtemp(join(tmpdir(), "lw-glob-home-"));
  t.after(() => rm(home, { recursive: true, force: true }));
  const project = join(home, ".littlewhale", "boards", "p");
  for (const path of ["src/a.js", ".littlewhale/tmp/c.js"]) {
    await mkdir(dirname(join(project, path)), { recursive: true });
    await writeFile(join(project, path), "x");
  }
  const result = await globIn(t, [], [], { pattern: "*.js", path: project });
  assert.equal(result.error, false, result.text);
  assert.deepEqual(result.text.split("\n"), [join(project, "src", "a.js")]);
});
