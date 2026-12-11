// The project-workspace feature through the public API, on the scripted model: the client's working-directory
// command, its refusals outside the folder, and the worktrees option over the worktrees family's tools.
import assert from "node:assert/strict";
import { mkdtemp, realpath, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { call, covers, harness, say, test, toolResults } from "../../../testing/index.mjs";
import { branches, commitAll } from "../../../tools/worktrees/e2e/repo.mjs";

const FEATURES = ["project-workspace"];
const WORKTREE_TOOLS = ["enter_worktree", "exit_worktree", "write"];

/** The text of each tool result the lead's last request carried. */
const texts = (h) => toolResults(h.requests().at(-1)).map((result) => result.text);

test("the working-directory command moves a session to a subfolder, and the next relative read resolves there", async (t) => {
  covers(t, "project-workspace#set-directory");
  const h = await harness(t, {
    features: FEATURES,
    agents: [{ tools: ["read"] }],
    files: { "note.txt": "at the root", "sub/note.txt": "in sub" },
    script: [say("Hello."), call("read", { file_path: "note.txt" }), say("Done.")],
  });
  await h.send("Hi.");
  const root = await realpath(h.folder);
  assert.deepEqual(await h.node.command("working-directory", { session: h.node.session }), { session: h.node.session, directory: root });
  assert.deepEqual(await h.node.command("working-directory", { session: h.node.session, path: "sub" }), { session: h.node.session, directory: join(root, "sub") });
  await h.send("Read the note.");
  assert.match(texts(h)[0], /in sub/);
});

test("a working directory outside the folder, or through a link that leads out, is refused and nothing moves", async (t) => {
  covers(t, "project-workspace#outside-refused");
  const away = await realpath(await mkdtemp(join(tmpdir(), "lw-away-")));
  t.after(() => rm(away, { recursive: true, force: true }));
  const h = await harness(t, { features: FEATURES, agents: [{ tools: ["read"] }], script: [say("Hello.")] });
  await h.send("Hi.");
  const root = await realpath(h.folder);
  await symlink(away, join(h.folder, "link"));
  const session = h.node.session;
  await assert.rejects(h.node.command("working-directory", { session, path: away }), { message: `The working directory cannot be ${away}: it is outside the environment's folder, ${root}. Choose a folder inside ${root}.` });
  await assert.rejects(h.node.command("working-directory", { session, path: "link" }), /The working directory cannot be link: it is outside the environment's folder/);
  await assert.rejects(h.node.command("working-directory", { session, path: ".." }), /it is outside the environment's folder/);
  assert.equal((await h.node.command("working-directory", { session })).directory, root);
});

test("with worktrees on, enter_worktree makes a branch and a checkout, writes land in it, and exit_worktree keeps the branch", async (t) => {
  covers(t, "project-workspace#worktree-enter-exit", "project-workspace.worktrees:on");
  const h = await harness(t, {
    features: FEATURES,
    agents: [{ tools: WORKTREE_TOOLS }],
    options: { "project-workspace": { worktrees: true } },
    files: { "a.txt": "a" },
    script: [call("enter_worktree", { name: "trial" }), call("write", { file_path: "b.txt", content: "made in the worktree" }), call("exit_worktree", {}), say("Done.")],
  });
  commitAll(h.folder);
  await h.send("Work in a worktree.");
  const files = await h.files();
  assert.equal(files[".agents/worktrees/trial/b.txt"], "made in the worktree");
  assert.equal("b.txt" in files, false);
  assert.deepEqual(branches(h.folder), ["main", "trial"]);
  assert.equal(JSON.parse(texts(h)[2]).branch, "trial");
});

test("with worktrees off, enter_worktree is refused with a sentence and no branch is made", async (t) => {
  covers(t, "project-workspace#worktrees-off", "project-workspace.worktrees:off");
  const h = await harness(t, {
    features: FEATURES,
    agents: [{ tools: WORKTREE_TOOLS }],
    options: { "project-workspace": { worktrees: false } },
    files: { "a.txt": "a" },
    script: [call("enter_worktree", { name: "trial" }), say("Refused.")],
  });
  commitAll(h.folder);
  await h.send("Work in a worktree.");
  assert.equal(texts(h)[0], "Error: enter_worktree was refused: this agent may not move into a git worktree here. Keep working in the current folder.");
  assert.deepEqual(branches(h.folder), ["main"]);
});

test("worktrees is each agent's: on for the lead while the harness has it off", async (t) => {
  covers(t, "project-workspace.worktrees:per-agent");
  const h = await harness(t, {
    features: FEATURES,
    agents: [{ tools: WORKTREE_TOOLS }],
    options: { "project-workspace": { worktrees: false } },
    agentOptions: { lead: { "project-workspace": { worktrees: true } } },
    files: { "a.txt": "a" },
    script: [call("enter_worktree", { name: "own" }), say("Done.")],
  });
  commitAll(h.folder);
  await h.send("Work in a worktree.");
  assert.equal(JSON.parse(texts(h)[0]).branch, "own");
  assert.deepEqual(branches(h.folder), ["main", "own"]);
});
