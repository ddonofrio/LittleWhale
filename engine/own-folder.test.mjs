// LittleWhale's own folder in a project (own-folder.mjs), against real folders and the git of this machine.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { makeOwnFolder, OWN_FOLDER } from "./own-folder.mjs";

/** A folder of the test's own, removed when it ends. */
function project(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "lw-own-folder-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}
const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8", env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" } });

test("a folder made in LittleWhale's own shows nothing in git's status, and git add takes none of it", (t) => {
  const root = project(t);
  git(root, "init", "--quiet");
  const folder = makeOwnFolder(root, `${OWN_FOLDER}/tmp/egress`, { mode: 0o700 });
  assert.equal(folder, join(root, ".littlewhale", "tmp", "egress"));
  writeFileSync(join(folder, "wgetrc"), "netrc = off\n");
  writeFileSync(join(root, "a.txt"), "the project's\n");
  assert.equal(git(root, "status", "--porcelain", "--untracked-files=all"), "?? a.txt\n");
  git(root, "add", "--all");
  assert.equal(git(root, "ls-files"), "a.txt\n");
  if (process.platform !== "win32") assert.equal(statSync(folder).mode & 0o777, 0o700);
});

test("the files that keep it to itself are written again when missing, and one that is there is left as it is", (t) => {
  const root = project(t);
  mkdirSync(join(root, OWN_FOLDER));
  writeFileSync(join(root, OWN_FOLDER, ".gitignore"), "tmp\n");
  makeOwnFolder(root);
  assert.equal(readFileSync(join(root, OWN_FOLDER, ".gitignore"), "utf8"), "tmp\n");
  rmSync(join(root, OWN_FOLDER, ".gitignore"));
  makeOwnFolder(root, `${OWN_FOLDER}/home`);
  assert.equal(readFileSync(join(root, OWN_FOLDER, ".gitignore"), "utf8"), "*\n");
  assert.deepEqual(readdirSync(join(root, OWN_FOLDER)).sort(), [".gitignore", ".ignore", "home"]);
});

test("a link in the folder's place is followed, as before, but no file is written through it", { skip: process.platform === "win32" && "a link needs rights on Windows" }, (t) => {
  const root = project(t);
  const elsewhere = project(t);
  symlinkSync(elsewhere, join(root, OWN_FOLDER));
  makeOwnFolder(root, `${OWN_FOLDER}/tmp`);
  assert.equal(existsSync(join(elsewhere, ".gitignore")), false);
});

test("a folder outside LittleWhale's own is refused", (t) => {
  const root = project(t);
  for (const path of ["src", `${OWN_FOLDER}/../src`, `${OWN_FOLDER}-other`]) assert.throws(() => makeOwnFolder(root, path), /is not a folder in \.littlewhale/);
  assert.deepEqual(readdirSync(root), []);
});
