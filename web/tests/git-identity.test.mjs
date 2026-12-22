// Whose commits a run's agents make: the person's identity as git chooses it, in a real repository, and what a
// person without one gets.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { runGit } from "../board-workspaces.mjs";
import { LITTLEWHALE, NO_AUTHOR_ENV, NO_IDENTITY_NOTE, identityEnv, runIdentity } from "../git-identity.mjs";

const NAMES = ["GIT_AUTHOR_NAME", "GIT_AUTHOR_EMAIL", "GIT_CONFIG_GLOBAL", "GIT_CONFIG_NOSYSTEM"];

/** A folder, and git's configuration of a person made for the test, `global` its text. */
async function place(t, global = "") {
  const root = await realpath(await mkdtemp(join(tmpdir(), "lw-identity-")));
  const before = NAMES.map((name) => [name, process.env[name]]);
  t.after(async () => {
    for (const [name, value] of before) if (value === undefined) delete process.env[name]; else process.env[name] = value;
    await rm(root, { recursive: true, force: true });
  });
  const config = join(root, "gitconfig");
  await writeFile(config, global);
  for (const name of NAMES) delete process.env[name];
  Object.assign(process.env, { GIT_CONFIG_GLOBAL: config, GIT_CONFIG_NOSYSTEM: "1" });
  const folder = join(root, "work");
  await mkdir(folder);
  return { folder, git: (...args) => execFileSync("git", args, { cwd: folder, encoding: "utf8" }) };
}

const ADA = "[user]\n\tname = Ada Person\n\temail = ada@example.com\n[credential]\n\thelper = store\n";
const identity = (folder) => runIdentity(folder, { run: runGit });

test("in a git checkout the person's own identity is the author and LittleWhale the committer, and nothing else is taken", async (t) => {
  const { folder, git } = await place(t, ADA);
  git("init", "-q");
  await mkdir(join(folder, "sub"));
  for (const where of [folder, join(folder, "sub")]) {
    assert.deepEqual(await identity(where), {
      env: { GIT_AUTHOR_NAME: "Ada Person", GIT_AUTHOR_EMAIL: "ada@example.com", GIT_COMMITTER_NAME: "LittleWhale", GIT_COMMITTER_EMAIL: "agent@littlewhale.invalid" },
      note: null,
    });
  }
});

test("the repository's own identity comes before the person's global one, and the server's author variables before both", async (t) => {
  const { folder, git } = await place(t, ADA);
  git("init", "-q");
  git("config", "user.email", "ada@work.example");
  assert.deepEqual((await identity(folder)).env, identityEnv({ name: "Ada Person", email: "ada@work.example" }));
  Object.assign(process.env, { GIT_AUTHOR_NAME: "Env Person", GIT_AUTHOR_EMAIL: "env@example.com" });
  assert.deepEqual((await identity(folder)).env, identityEnv({ name: "Env Person", email: "env@example.com" }));
});

test("a folder that is no git checkout gets nothing", async (t) => {
  const { folder } = await place(t, ADA);
  assert.deepEqual(await identity(folder), { env: {}, note: null });
});

test("with no identity, or half of one, git refuses the commit in its own words, and the note says what to set", async (t) => {
  const { folder, git } = await place(t, "[user]\n\tname = Ada Person\n");
  git("init", "-q");
  const { env, note } = await identity(folder);
  assert.deepEqual([env, note], [NO_AUTHOR_ENV, NO_IDENTITY_NOTE]);
  assert.equal(env.GIT_COMMITTER_NAME, LITTLEWHALE.name);
  assert.throws(() => execFileSync("git", ["commit", "-q", "--allow-empty", "-m", "one"], { cwd: folder, env: { ...process.env, ...env }, stdio: "pipe" }), /Please tell me who you are/);
});
