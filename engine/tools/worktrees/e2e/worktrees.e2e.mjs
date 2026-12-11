// The worktrees family through the public API, on the scripted model: entering and leaving git worktrees of the
// environment's checkout.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, realpath, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { call, covers, harness, say, test, toolNames, toolResults } from "../../../testing/index.mjs";
import { branches, commitAll } from "./repo.mjs";

/** The features this file's harnesses mount: an end-to-end test runs exactly the features it names. */
const FEATURES = ["environment"];

const TOOLS = ["enter_worktree", "exit_worktree"];

/** Open a node on a git checkout holding `files`, run `script`, and resolve with the harness and each tool result's text. */
async function inCheckout(t, script, files = { "a.txt": "a" }) {
  const h = await harness(t, { features: FEATURES, agents: [{ tools: TOOLS }], files, script: [...script, say("Done.")] });
  commitAll(h.folder);
  await h.send("Work in a worktree.");
  return { h, texts: toolResults(h.requests().at(-1)).map((result) => result.text) };
}

test("enter_worktree creates a checkout on a new branch inside the environment and moves the session into it", async (t) => {
  covers(t, "tool.enter_worktree:valid");
  const { h, texts } = await inCheckout(t, [call("enter_worktree", {})]);
  const root = await realpath(h.folder);
  const entered = JSON.parse(texts[0]);
  assert.equal(entered.created, true);
  assert.equal(entered.repositoryRoot, root);
  assert.equal(entered.path, join(root, ".agents/worktrees", entered.branch));
  assert.match(entered.branch, /^dsh-[0-9a-f]{8}-?[0-9a-f]*$/);
  assert.deepEqual(branches(h.folder), [entered.branch, "main"].sort());
  assert.equal((await h.files())[`.agents/worktrees/${entered.branch}/a.txt`], "a");
  assert.deepEqual(toolNames(h.requests()[0]).sort(), TOOLS);
});

test("a named worktree is created once and entered again by its name", async (t) => {
  covers(t, "tool.enter_worktree:name");
  const { texts } = await inCheckout(t, [call("enter_worktree", { name: "feature-x" }), call("exit_worktree", {}), call("enter_worktree", { name: "feature-x" })]);
  assert.equal(JSON.parse(texts[0]).created, true);
  assert.equal(JSON.parse(texts[0]).branch, "feature-x");
  assert.equal(JSON.parse(texts[2]).created, false);
});

test("a worktree name of the wrong type comes back as an error naming it", async (t) => {
  covers(t, "tool.enter_worktree:invalid-arguments");
  const { texts } = await inCheckout(t, [call("enter_worktree", { name: 5 })]);
  assert.equal(texts[0], 'Error: invalid arguments: "name" must be a string');
});

test("a start revision git cannot resolve is reported with git's words, and nothing is created", async (t) => {
  covers(t, "tool.enter_worktree:failure");
  const { h, texts } = await inCheckout(t, [call("enter_worktree", { from: "no-such-revision" })]);
  assert.equal(texts[0], "Error: worktree command failed (128): fatal: Needed a single revision");
  assert.deepEqual(branches(h.folder), ["main"]);
});

test("a worktree that would be created outside the environment is denied by the sandbox", async (t) => {
  covers(t, "tool.enter_worktree:boundary");
  // A checkout outside the temporary folders the sandbox lets commands write, whose subfolder is the environment:
  // its worktree pool is in the checkout's root, above the environment.
  const repository = await mkdtemp(fileURLToPath(new URL("./.outside-", import.meta.url)));
  t.after(() => rm(repository, { recursive: true, force: true }));
  await mkdir(join(repository, "env"));
  await writeFile(join(repository, "env/a.txt"), "a");
  commitAll(repository);
  const h = await harness(t, { features: FEATURES, agents: [{ tools: TOOLS }], script: [call("enter_worktree", { name: "away" }), say("Denied.")] });
  const node = await h.open({ environment: { folder: join(repository, "env") } });
  t.after(() => node.close());
  await node.send({ text: "Make a worktree." });
  const text = toolResults(h.requests().at(-1)).at(-1).text;
  assert.match(text, /^Error: Could not finish worktree away at .*\.agents\/worktrees\/away\. .*EPERM: operation not permitted/);
  assert.deepEqual(await readdir(repository), [".git", "env"]);
  assert.deepEqual(branches(repository), ["main"]);
});

test("exit_worktree returns the session to the checkout it came from and keeps the worktree", async (t) => {
  covers(t, "tool.exit_worktree:valid");
  const { h, texts } = await inCheckout(t, [call("enter_worktree", { name: "trial" }), call("exit_worktree", {})]);
  const left = JSON.parse(texts[1]);
  assert.equal(left.branch, "trial");
  assert.equal(left.repositoryRoot, await realpath(h.folder));
  assert.deepEqual(branches(h.folder), ["main", "trial"]);
});

test("exit_worktree outside any worktree says the session is in none", async (t) => {
  covers(t, "tool.exit_worktree:failure");
  const { h, texts } = await inCheckout(t, [call("exit_worktree", {})]);
  assert.equal(texts[0], `Error: cannot exit a worktree: no recorded worktree contains the working directory "${await realpath(h.folder)}"`);
});
