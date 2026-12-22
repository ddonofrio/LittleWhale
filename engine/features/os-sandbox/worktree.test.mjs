import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { bwrapArgs, seatbeltProfile } from "./profile.mjs";
import { branchOf, linkedWorktree, validBranch, WORKTREE_BWRAP_NOTICE, worktreeGrant } from "./worktree.mjs";
import feature from "./feature.mjs";

/** Git's environment for these tests: none of the user's configuration, a fixed author. */
const GIT_ENV = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_AUTHOR_NAME: "a", GIT_AUTHOR_EMAIL: "a@b", GIT_COMMITTER_NAME: "a", GIT_COMMITTER_EMAIL: "a@b" };
const git = (cwd, ...args) => execFileSync("git", args, { cwd, env: GIT_ENV, stdio: "pipe" }).toString().trim();

/** A main repository with a linked worktree on `task`, in a fresh temporary folder. */
function layout(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "lw-wt-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, "main"));
  git(join(root, "main"), "init", "-q", "-b", "main");
  git(join(root, "main"), "commit", "-q", "--allow-empty", "-m", "one");
  git(join(root, "main"), "branch", "other");
  git(join(root, "main"), "worktree", "add", "-q", "-b", "task", join(root, "wt"));
  return { root, main: join(root, "main"), worktree: join(root, "wt"), common: join(root, "main/.git") };
}

test("a linked worktree is found from its .git file, with its git folders and the branch it has checked out", (t) => {
  const { worktree, common } = layout(t);
  assert.deepEqual(linkedWorktree(worktree), { common, admin: join(common, "worktrees/wt"), name: "wt", branch: "task" });
});

test("a folder that is not a linked worktree has none: the main checkout, a plain folder, a missing folder", (t) => {
  const { main, root } = layout(t);
  assert.equal(linkedWorktree(main), null);
  mkdirSync(join(root, "plain"));
  assert.equal(linkedWorktree(join(root, "plain")), null);
  assert.equal(linkedWorktree(join(root, "missing")), null);
});

test("a .git file that names a git folder without commondir, such as a submodule's, is not a linked worktree", (t) => {
  const { root } = layout(t);
  mkdirSync(join(root, "modules/sub"), { recursive: true });
  writeFileSync(join(root, "modules/sub/HEAD"), "ref: refs/heads/main\n");
  mkdirSync(join(root, "sub"));
  writeFileSync(join(root, "sub/.git"), `gitdir: ${join(root, "modules/sub")}\n`);
  assert.equal(linkedWorktree(join(root, "sub")), null);
});

test("a .git file that names another folder's worktree is refused: the worktree's gitdir must point back to it", (t) => {
  const { root, common } = layout(t);
  mkdirSync(join(root, "impostor"));
  writeFileSync(join(root, "impostor/.git"), `gitdir: ${join(common, "worktrees/wt")}\n`);
  assert.equal(linkedWorktree(join(root, "impostor")), null);
});

test("a relative gitdir is read from the worktree's folder", (t) => {
  const { worktree, common } = layout(t);
  writeFileSync(join(worktree, ".git"), "gitdir: ../main/.git/worktrees/wt\n");
  assert.equal(linkedWorktree(worktree)?.common, common);
});

test("a detached worktree, or one whose branch another checkout has, gets no branch", (t) => {
  const { worktree, main, common } = layout(t);
  git(worktree, "checkout", "-q", "--detach");
  assert.equal(linkedWorktree(worktree).branch, null);
  // Git refuses to check out main twice; a HEAD written by hand is still not granted.
  writeFileSync(join(common, "worktrees/wt/HEAD"), "ref: refs/heads/main\n");
  assert.equal(linkedWorktree(worktree).branch, null);
  git(main, "worktree", "add", "-q", "--detach", join(main, "../third"));
  writeFileSync(join(common, "worktrees/third/HEAD"), "ref: refs/heads/other\n");
  writeFileSync(join(common, "worktrees/wt/HEAD"), "ref: refs/heads/other\n");
  assert.equal(linkedWorktree(worktree).branch, null);
});

test("a branch is read from HEAD only when it is a plain name under refs/heads", () => {
  assert.equal(branchOf("ref: refs/heads/task/42\n"), "task/42");
  assert.equal(branchOf("ref: refs/tags/v1\n"), null);
  assert.equal(branchOf("0123456789abcdef0123456789abcdef01234567\n"), null);
  for (const name of ["../config", "a/../../b", "/abs", "a//b", "a/", "-x", "a.lock", "a\\b", "a\nb", "", "a/.b", "a@{1}"]) assert.equal(validBranch(name), false, name);
  for (const name of ["task", "task/42", "feature-x.y"]) assert.equal(validBranch(name), true, name);
});

test("the grant: the worktree's own git folder (not the folder itself, which cannot be moved) but its HEAD, gitdir, commondir, and config.worktree, the object store but its packs and info, the branch's ref, lock, and reflog, and packed-refs' lock", () => {
  const grant = worktreeGrant({ common: "/r/.git", admin: "/r/.git/worktrees/wt", name: "wt", branch: "task/42" });
  assert.deepEqual(grant, {
    read: ["/r/.git"],
    writeFolders: ["/r/.git/worktrees/wt", "/r/.git/objects"],
    writeFiles: ["/r/.git/refs/heads/task/42", "/r/.git/refs/heads/task/42.lock", "/r/.git/logs/refs/heads/task/42", "/r/.git/packed-refs.lock"],
    readOnlyFolders: ["/r/.git/objects/pack", "/r/.git/objects/info"],
    readOnlyPaths: ["/r/.git/worktrees/wt", "/r/.git/objects", "/r/.git/worktrees/wt/HEAD", "/r/.git/worktrees/wt/gitdir", "/r/.git/worktrees/wt/commondir", "/r/.git/worktrees/wt/config.worktree"],
  });
  assert.deepEqual(worktreeGrant({ common: "/r/.git", admin: "/r/.git/worktrees/wt", name: "wt", branch: null }).writeFiles, ["/r/.git/packed-refs.lock"]);
});

const GRANT = worktreeGrant({ common: "/r/.git", admin: "/r/.git/worktrees/wt", name: "wt", branch: "task" });

test("the Seatbelt profile lets a worktree write its grant, keeps packs, info, and the worktree's HEAD and metadata denied, and reads the git folder under the narrow scope", () => {
  const profile = seatbeltProfile({ environment: "/w", readScope: "environment-and-system", gitReadOnly: false, gitWorktree: GRANT, network: { mode: "allow" } });
  assert.match(profile, /\n\(allow file-write\* \(subpath "\/r\/\.git\/worktrees\/wt"\) \(subpath "\/r\/\.git\/objects"\) \(literal "\/r\/\.git\/refs\/heads\/task"\) \(literal "\/r\/\.git\/refs\/heads\/task\.lock"\) \(literal "\/r\/\.git\/logs\/refs\/heads\/task"\) \(literal "\/r\/\.git\/packed-refs\.lock"\)\)\n\(deny file-write\* \(subpath "\/r\/\.git\/objects\/pack"\) \(subpath "\/r\/\.git\/objects\/info"\) \(literal "\/r\/\.git\/worktrees\/wt"\) \(literal "\/r\/\.git\/objects"\) \(literal "\/r\/\.git\/worktrees\/wt\/HEAD"\) \(literal "\/r\/\.git\/worktrees\/wt\/gitdir"\) \(literal "\/r\/\.git\/worktrees\/wt\/commondir"\) \(literal "\/r\/\.git\/worktrees\/wt\/config\.worktree"\)\)\n/);
  assert.match(profile.split("\n").find((line) => line.startsWith("(allow file-read-data")), /\(subpath "\/r\/\.git"\)/);
  assert.doesNotMatch(profile, /\(subpath "\/r\/\.git"\) .*file-write|file-write\* \(subpath "\/r\/\.git"\)/);
  const all = seatbeltProfile({ environment: "/w", readScope: "all", gitReadOnly: false, gitWorktree: GRANT, network: { mode: "allow" } });
  assert.doesNotMatch(all, /file-read-data/);
});

test("with gitReadOnly the worktree grant is left out, and without a grant the profile is what it was", () => {
  const base = { environment: "/w", readScope: "environment-and-system", network: { mode: "allow" } };
  assert.doesNotMatch(seatbeltProfile({ ...base, gitReadOnly: true, gitWorktree: GRANT }), /\/r\/\.git/);
  assert.equal(seatbeltProfile({ ...base, gitReadOnly: false, gitWorktree: null }), seatbeltProfile({ ...base, gitReadOnly: false }));
  assert.deepEqual(bwrapArgs({ ...base, gitReadOnly: true, gitWorktree: GRANT }).filter((arg) => arg.startsWith("/r")), []);
  assert.deepEqual(bwrapArgs({ ...base, gitReadOnly: false, gitWorktree: null }), bwrapArgs({ ...base, gitReadOnly: false }));
});

test("the bubblewrap arguments leave the grant out: there a commit cannot move its branch, and the worktree's metadata could not all be kept read-only", () => {
  const base = { environment: "/w", readScope: "environment-and-system", gitReadOnly: false, network: { mode: "allow" } };
  assert.deepEqual(bwrapArgs({ ...base, gitWorktree: GRANT }), bwrapArgs(base));
  assert.match(WORKTREE_BWRAP_NOTICE, /bubblewrap/);
  assert.match(WORKTREE_BWRAP_NOTICE, /macOS/);
});

test("gitWorktreeCommits is a per-agent toggle, off in every preset, and compile gives it to the launcher", () => {
  const option = feature.options.find((item) => item.id === "gitWorktreeCommits");
  assert.equal(option.kind, "toggle");
  assert.equal(option.perAgent, true);
  assert.deepEqual(option.presets, { littlewhale: false, deepseek: false, kilo: false, unsloth: false });
  const definition = { agents: [{ id: "lead", tools: ["bash"] }] };
  const out = feature.compile({ definition, optionsFor: () => ({ sandbox: "os-required", sandboxReadScope: "all", gitReadOnly: false, gitWorktreeCommits: true, outsideHardLinks: "notice", escalation: "off" }), paths: { environment: "/w", swarmMemory: "/home/swarm-memory" }, families: [] });
  assert.equal(out.root[0].config.agents["lw-lead"].gitWorktreeCommits, true);
});
