import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { test } from "node:test";
import { cloneText, createLocks, ensureRepository } from "./cache.mjs";
import { gitArgv, runCommand } from "./git.mjs";
import { parseReference } from "./repository.mjs";

/** Git, with no user configuration, run in a folder. */
const sh = (cwd, ...args) => execFileSync("git", ["-c", "user.name=Whale", "-c", "user.email=whale@example.org", "-c", "init.defaultBranch=main", ...args], { cwd, encoding: "utf8", env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null" } });

/** A source repository with one commit on main and one on `dev`, and an empty cache. */
function fixture(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "lw-repos-cache-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const source = join(root, "source");
  sh(root, "init", "-q", source);
  writeFileSync(join(source, "README.md"), "pod one\n");
  sh(source, "add", ".");
  sh(source, "commit", "-q", "-m", "one");
  sh(source, "checkout", "-q", "-b", "dev");
  writeFileSync(join(source, "dev.txt"), "dev\n");
  sh(source, "add", ".");
  sh(source, "commit", "-q", "-m", "dev");
  sh(source, "checkout", "-q", "main");
  const reference = parseReference(pathToFileURL(source).href);
  const git = (args, { cwd }) => runCommand({ argv: gitArgv("git", args), cwd });
  return { root, source, reference, cache: join(root, "cache"), git, locks: createLocks() };
}

const skip = !existsSync("/usr/bin/git") && !process.env.PATH?.split(":").some((dir) => existsSync(join(dir, "git"))) && "git is not installed";

test("a repository not in the cache is cloned, then reused as cached", { skip }, async (t) => {
  const { reference, cache, git, locks, source } = fixture(t);
  const first = await ensureRepository({ reference, root: cache, git, locks });
  assert.equal(first.status, "cloned");
  assert.equal(first.branch, "main");
  assert.equal(first.head, sh(source, "rev-parse", "HEAD").trim());
  assert.equal(readFileSync(join(first.localPath, "README.md"), "utf8"), "pod one\n");
  const second = await ensureRepository({ reference, root: cache, git, locks });
  assert.equal(second.status, "cached");
  assert.equal(cloneText(second), `Repository ready: ${reference.label}\nStatus: cached\nLocal path: ${second.localPath}\nBranch: main\nHEAD: ${first.head}`);
});

test("a refresh fetches and resets the checkout to the remote's newest commit", { skip }, async (t) => {
  const { reference, cache, git, locks, source } = fixture(t);
  const first = await ensureRepository({ reference, root: cache, git, locks });
  writeFileSync(join(source, "README.md"), "pod two\n");
  sh(source, "commit", "-q", "-am", "two");
  const refreshed = await ensureRepository({ reference, refresh: true, root: cache, git, locks });
  assert.equal(refreshed.status, "refreshed");
  assert.equal(refreshed.head, sh(source, "rev-parse", "HEAD").trim());
  assert.equal(readFileSync(join(first.localPath, "README.md"), "utf8"), "pod two\n");
});

test("a branch is cloned into a folder of its own", { skip }, async (t) => {
  const { reference, cache, git, locks } = fixture(t);
  const dev = await ensureRepository({ reference, branch: "dev", root: cache, git, locks });
  assert.match(dev.localPath, /@dev$/);
  assert.equal(dev.branch, "dev");
  assert.equal(existsSync(join(dev.localPath, "dev.txt")), true);
});

test("a folder in the cache that is no clone of the remote is replaced", { skip }, async (t) => {
  const { reference, cache, git, locks } = fixture(t);
  const first = await ensureRepository({ reference, root: cache, git, locks });
  rmSync(join(first.localPath, ".git"), { recursive: true });
  writeFileSync(join(first.localPath, "stale.txt"), "x");
  const again = await ensureRepository({ reference, root: cache, git, locks });
  assert.equal(again.status, "cloned");
  assert.equal(existsSync(join(first.localPath, "stale.txt")), false);
});

test("a clone git refuses fails with git's own words", { skip }, async (t) => {
  const { root, cache, git, locks } = fixture(t);
  const missing = parseReference(pathToFileURL(join(root, "missing")).href);
  await assert.rejects(ensureRepository({ reference: missing, root: cache, git, locks }), (error) => {
    assert.equal(error.operation, "clone");
    assert.match(error.message, /does not appear to be a git repository|not found|Could not read/i);
    return true;
  });
});

test("calls on one folder wait for each other", async () => {
  const locks = createLocks();
  const order = [];
  await Promise.all([
    locks.with("a", async () => { order.push("1 start"); await new Promise((r) => setTimeout(r, 20)); order.push("1 end"); }),
    locks.with("a", async () => { order.push("2"); }),
  ]);
  assert.deepEqual(order, ["1 start", "1 end", "2"]);
});
