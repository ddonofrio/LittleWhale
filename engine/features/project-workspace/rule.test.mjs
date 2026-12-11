import assert from "node:assert/strict";
import { homedir } from "node:os";
import { test } from "node:test";
import { checkDirectory, outsideText, refusesWorktree, resolveDirectory, WORKTREE_TOOLS, worktreesOffText } from "./rule.mjs";

test("resolveDirectory resolves a relative path against the session's current directory, and ~ against home", () => {
  assert.equal(resolveDirectory("sub", "/env/a"), "/env/a/sub");
  assert.equal(resolveDirectory("../b", "/env/a"), "/env/b");
  assert.equal(resolveDirectory("/env/c/", "/env/a"), "/env/c");
  assert.equal(resolveDirectory("~", "/env"), homedir());
});

test("checkDirectory accepts the folder itself and a folder inside it", () => {
  assert.deepEqual(checkDirectory({ path: ".", folder: "/env", current: "/env" }), { ok: true, path: "/env" });
  assert.deepEqual(checkDirectory({ path: "sub/deep", folder: "/env", current: "/env" }), { ok: true, path: "/env/sub/deep" });
});

test("checkDirectory refuses a path that climbs out, an absolute path outside, and a link that leads out", () => {
  assert.deepEqual(checkDirectory({ path: "..", folder: "/env", current: "/env" }), { ok: false, error: outsideText("..", "/env") });
  assert.deepEqual(checkDirectory({ path: "/etc", folder: "/env", current: "/env" }), { ok: false, error: outsideText("/etc", "/env") });
  const real = (path) => (path.startsWith("/env/link") ? path.replace("/env/link", "/away") : path);
  assert.deepEqual(checkDirectory({ path: "link/x", folder: "/env", current: "/env", real }), { ok: false, error: outsideText("link/x", "/env") });
});

test("checkDirectory gives the real path of an accepted folder", () => {
  const real = (path) => path.replace("/env/alias", "/env/real");
  assert.deepEqual(checkDirectory({ path: "alias", folder: "/env", current: "/env", real }), { ok: true, path: "/env/real" });
});

test("checkDirectory refuses an empty path", () => {
  assert.equal(checkDirectory({ path: "", folder: "/env", current: "/env" }).ok, false);
});

test("the refusal texts name the path and the folder", () => {
  assert.equal(outsideText("/etc", "/env"), "The working directory cannot be /etc: it is outside the environment's folder, /env. Choose a folder inside /env.");
  assert.equal(
    worktreesOffText("enter_worktree"),
    "enter_worktree was refused: this agent may not move into a git worktree here. Keep working in the current folder.",
  );
});

test("only enter_worktree is refused when worktrees are off; leaving one is never refused", () => {
  assert.deepEqual(WORKTREE_TOOLS, ["enter_worktree"]);
  assert.equal(refusesWorktree("enter_worktree", false), true);
  assert.equal(refusesWorktree("enter_worktree", true), false);
  assert.equal(refusesWorktree("exit_worktree", false), false);
  assert.equal(refusesWorktree("read", false), false);
});
