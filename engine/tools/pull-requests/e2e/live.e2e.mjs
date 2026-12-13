// The pull-requests family on a live small model: asked in plain words, the model prepares the working folder for a
// change, lists the pull requests, reads one, and publishes a change, each unaided. Runs with LITTLEWHALE_E2E=live or
// all, and is skipped without an OpenRouter key.
import assert from "node:assert/strict";
import { mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { covers, liveHarness, liveTest } from "../../../testing/index.mjs";
import { recordText } from "../record.mjs";
import { git, gitOk, initRepository, writeFiles } from "./repo.mjs";

const PROMPT = "You are a software engineer who works in a git repository with your tools. Do what you are asked with the tools that fit it.";
const TOOLS = ["pull_request_start", "pull_request_list", "pull_request_read", "pull_request_create", "read", "glob"];

/** The names of the tools the lead called, in order. */
const called = (h) => h.sessionEvents().filter((event) => event.type === "tool/call").map((event) => event.data.name);

/** A live harness whose working folder is a repository on main. */
async function repository(t, live) {
  const h = await liveHarness(t, { agents: [{ tools: TOOLS, prompt: PROMPT }] }, live);
  initRepository(h.folder, { "README.md": "# Pod\n", "greeting.txt": "Hello.\n" });
  return h;
}

liveTest("a live small model asked to get ready for a new change calls pull_request_start", async (t, live) => {
  covers(t, "tool.pull_request_start:live");
  const h = await repository(t, live);
  writeFiles(h.folder, { "scratch.txt": "notes\n" });
  const answer = await h.send("Get the working folder ready for a new change, starting from the latest code.");
  assert.equal(answer.error, false, answer.text);
  assert.ok(called(h).includes("pull_request_start"), `the model called ${called(h).join(", ") || "no tool"}`);
  assert.equal(gitOk(h.folder, "symbolic-ref", "-q", "HEAD"), false);
});

liveTest("a live small model asked whether a change is already waiting for review calls pull_request_list", async (t, live) => {
  covers(t, "tool.pull_request_list:live");
  const h = await repository(t, live);
  const answer = await h.send("Is there already an open pull request that changes the greeting? Check before anything else.");
  assert.equal(answer.error, false, answer.text);
  assert.ok(called(h).includes("pull_request_list"), `the model called ${called(h).join(", ") || "no tool"}`);
});

liveTest("a live small model asked what a pull request changes calls pull_request_read", async (t, live) => {
  covers(t, "tool.pull_request_read:live");
  const h = await repository(t, live);
  const base = git(h.folder, "rev-parse", "HEAD");
  git(h.folder, "checkout", "--quiet", "-b", "1-greet-the-pod-warmly");
  writeFiles(h.folder, { "greeting.txt": "Hello, dear pod.\n" });
  git(h.folder, "commit", "--quiet", "-am", "Greet the pod warmly");
  const commit = git(h.folder, "rev-parse", "HEAD");
  git(h.folder, "checkout", "--quiet", "main");
  const folder = join(h.home, "pull-requests", "env");
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, "repository.json"), JSON.stringify({ path: realpathSync(h.folder), lastNumber: 1 }));
  const time = new Date().toISOString();
  writeFileSync(join(folder, "0001-greet-the-pod-warmly.md"), recordText({
    number: 1, title: "Greet the pod warmly", state: "open", branch: "1-greet-the-pod-warmly", base: "main", baseCommit: base, commit, repository: realpathSync(h.folder),
    author: "LittleWhale <agent@littlewhale.invalid>", createdAt: time, updatedAt: time, files: [{ path: "greeting.txt", additions: 1, deletions: 1 }], body: "The greeting was curt.",
  }));
  writeFileSync(join(folder, "0001-greet-the-pod-warmly.diff"), git(h.folder, "diff", base, commit));
  const answer = await h.send("Read pull request #1 and tell me exactly which line of the greeting it changes.");
  assert.equal(answer.error, false, answer.text);
  assert.ok(called(h).includes("pull_request_read"), `the model called ${called(h).join(", ") || "no tool"}`);
});

liveTest("a live small model asked to publish a finished change calls pull_request_create", async (t, live) => {
  covers(t, "tool.pull_request_create:live");
  const h = await repository(t, live);
  writeFiles(h.folder, { "greeting.txt": "Hello, pod.\n" });
  const answer = await h.send("I changed greeting.txt to greet the pod, and the change is complete and tested. Publish it as a pull request for review.");
  assert.equal(answer.error, false, answer.text);
  assert.ok(called(h).includes("pull_request_create"), `the model called ${called(h).join(", ") || "no tool"}`);
  assert.match(git(h.folder, "for-each-ref", "--format=%(refname:short)", "refs/heads/"), /^1-/m);
});
