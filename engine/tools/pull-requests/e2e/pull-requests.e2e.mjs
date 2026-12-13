// The pull-requests family through the public API, on the scripted model, in repositories each test makes with git:
// preparing the working folder for a new change (stashing what was not committed, starting from an upstream),
// publishing a change as a branch with one commit and a record, numbering, what is never published, listing and
// reading pull requests whose states follow git, the errors each tool reports, and a machine without git.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { realpath } from "node:fs/promises";
import { dirname, join } from "node:path";
import { call, covers, harness, say, test, toolNames, toolResults } from "../../../testing/index.mjs";
import { DIFF_CUT_LINE, MAX_DIFF_BYTES } from "../record.mjs";
import { CONTENT_NOTICE } from "../texts.mjs";
import { commitFiles, git, gitOk, initRepository, temporaryRepository, writeFiles } from "./repo.mjs";

const TOOLS = ["pull_request_start", "pull_request_list", "pull_request_read", "pull_request_create"];

/** Each tool result the lead's model read, in order. */
const resultsOf = (h) => h.requests().slice(1).map((request) => toolResults(request).at(-1).text);

/**
 * A harness whose lead has the four tools and makes the calls given, then answers. `before(h)` runs before the
 * message is sent, to make the repositories.
 */
async function run(t, steps, { before, ...spec } = {}) {
  const h = await harness(t, { agents: [{ tools: TOOLS }], script: [...steps, say("Done.")], ...spec });
  await before?.(h);
  await h.send("Go.");
  return h;
}

/** A change and its pull request: a file written between start and create, made while the model waits. */
const change = (h, files) => ({ until: async () => writeFiles(h.folder, files) });

/** The records folder of a repository named `name` under the engine's home. */
const recordsOf = (h, name = "env") => join(h.home, "pull-requests", name);

/** The front matter of a record, read with its fields as JSON. */
function frontOf(path) {
  const front = readFileSync(path, "utf8").split("\n---\n")[0].split("\n").slice(1);
  return Object.fromEntries(front.map((line) => /^(\w+): (.*)$/.exec(line)).filter(Boolean).map((match) => [match[1], JSON.parse(match[2])]));
}

/**
 * A harness whose steps publish one pull request per title: start, write the title's file, create.
 * @param {string[]} titles
 */
function publishSteps(titles, files = (index) => ({ [`change-${index + 1}.txt`]: `Change ${index + 1}\n` })) {
  let h;
  const steps = titles.flatMap((title, index) => [
    call("pull_request_start"),
    call("pull_request_create", { title, body: `Why ${title}.` }, { until: async () => writeFiles(h.folder, files(index)) }),
  ]);
  return { steps, bind: (harnessed) => (h = harnessed) };
}

/** Run the publishing steps, with `extra` steps after them. */
async function publish(t, titles, { extra = [], files, before, ...spec } = {}) {
  const { steps, bind } = publishSteps(titles, files);
  const h = await harness(t, { agents: [{ tools: TOOLS }], script: [...steps, ...extra, say("Done.")], ...spec });
  bind(h);
  if (before) await before(h);
  else initRepository(h.folder);
  return h;
}

test("pull_request_start puts the working folder on the base's latest commit, on no branch", async (t) => {
  covers(t, "tool.pull_request_start:valid");
  let head;
  const h = await run(t, [call("pull_request_start")], {
    before: (h) => {
      head = initRepository(h.folder);
      git(h.folder, "checkout", "--quiet", "-b", "work");
      commitFiles(h.folder, { "notes.md": "old work\n" }, "Old work");
    },
  });
  assert.equal(h.lastToolResult().text, `Ready for a new change in env.\nCommit: ${head.slice(0, 7)} Initial commit (branch main)\nStashed: nothing\nOpen pull requests: 0`);
  assert.equal(git(h.folder, "rev-parse", "HEAD"), head);
  assert.equal(gitOk(h.folder, "symbolic-ref", "-q", "HEAD"), false);
  assert.equal(gitOk(h.folder, "rev-parse", "--verify", "refs/heads/work"), true);
});

test("pull_request_start in a folder that is not a repository says so", async (t) => {
  covers(t, "tool.pull_request_start:failure");
  const h = await run(t, [call("pull_request_start")]);
  assert.equal(h.lastToolResult().text, "Error: The working folder is not a git repository, so there is nothing to make a pull request from.");
});

test("pull_request_start puts uncommitted changes in a stash the result names", async (t) => {
  covers(t, "tool.pull_request_start:stash");
  const h = await run(t, [call("pull_request_start")], {
    before: (h) => {
      initRepository(h.folder);
      writeFiles(h.folder, { "README.md": "# Pod, changed\n", "draft.txt": "half done\n" });
    },
  });
  assert.match(h.lastToolResult().text, /^Ready for a new change in env\.\nCommit: [0-9a-f]{7} Initial commit \(branch main\)\nStashed: 2 file\(s\), as "littlewhale: before a new change \(\d{4}-\d\d-\d\dT[\d:.]+Z\)"\nOpen pull requests: 0$/);
  assert.equal(git(h.folder, "status", "--porcelain"), "");
  assert.match(git(h.folder, "stash", "list"), /littlewhale: before a new change/);
  assert.equal(git(h.folder, "show", "stash@{0}^3:draft.txt"), "half done");
});

test("with an upstream, pull_request_start starts from the upstream's checked-out branch", async (t) => {
  covers(t, "tool.pull_request_start:upstream");
  const upstream = temporaryRepository(t, "Pod", { "README.md": "# Upstream pod\n" });
  const h = await run(t, [call("pull_request_start")], {
    features: ["pull-requests"],
    options: { "pull-requests": { upstream: upstream.path } },
    before: (h) => initRepository(h.folder, null),
  });
  assert.equal(h.lastToolResult().text, `Ready for a new change in Pod.\nCommit: ${upstream.head.slice(0, 7)} Initial commit (branch main)\nStashed: nothing\nOpen pull requests: 0`);
  assert.equal(git(h.folder, "rev-parse", "HEAD"), upstream.head);
  assert.equal(readFileSync(join(h.folder, "README.md"), "utf8"), "# Upstream pod\n");
});

test("a base branch that does not exist is named, with the branches there are", async (t) => {
  covers(t, "tool.pull_request_start:boundary");
  const h = await run(t, [call("pull_request_start")], {
    features: ["pull-requests"],
    options: { "pull-requests": { baseBranch: "develop" } },
    before: (h) => initRepository(h.folder),
  });
  assert.equal(h.lastToolResult().text, "Error: The branch develop, which changes start from, does not exist. The branches are: main. Tell the user to set baseBranch in the harness's Pull requests options to one of them.");
});

test("under OS isolation that reads only the environment, an upstream elsewhere cannot be read", { skip: process.platform !== "darwin" && "the sandbox's read scope is tested on macOS, under Seatbelt" }, async (t) => {
  covers(t, "tool.pull_request_start:boundary");
  const upstream = temporaryRepository(t, "Pod");
  const h = await run(t, [call("pull_request_start")], {
    features: ["pull-requests", "os-sandbox"],
    options: { "pull-requests": { upstream: upstream.path }, "os-sandbox": { sandbox: "os-required", sandboxReadScope: "environment-and-system" } },
    before: (h) => initRepository(h.folder, null),
  });
  assert.match(h.lastToolResult().text, new RegExp(`^Error: The upstream ${upstream.path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} cannot be read from the sandbox .*sandboxReadScope`, "s"));
});

test("under OS isolation that reads everything, the tools start from an upstream elsewhere and deliver to it", { skip: process.platform !== "darwin" && "the sandbox's read scope is tested on macOS, under Seatbelt" }, async (t) => {
  covers(t, "tool.pull_request_start:boundary", "tool.pull_request_create:upstream");
  const upstream = temporaryRepository(t, "Pod");
  const h = await publish(t, ["Add a greeting"], {
    features: ["pull-requests", "os-sandbox"],
    options: { "pull-requests": { upstream: upstream.path }, "os-sandbox": { sandbox: "os-required", sandboxReadScope: "all" } },
    before: (h) => initRepository(h.folder, null),
  });
  await h.send("Go.");
  assert.match(h.lastToolResult().text, /^Pull request #1 created: Add a greeting\n/);
  assert.equal(git(upstream.path, "rev-parse", "refs/heads/1-add-a-greeting"), git(h.folder, "rev-parse", "HEAD"));
});

test("pull_request_create commits every change to a new branch and records the pull request", async (t) => {
  covers(t, "tool.pull_request_create:valid", "pull-requests#records-kept", "pull-requests.pullRequestsFolder:empty", "pull-requests.branchPrefix:empty", "pull-requests.authorName:empty", "pull-requests.authorEmail:empty", "pull-requests.upstream:empty", "pull-requests.baseBranch:empty");
  let h;
  let base;
  h = await run(t, [
    call("pull_request_start"),
    call("pull_request_create", { title: "Add a greeting", body: "The pod had no greeting.\n\nTested by reading it." }, { until: async () => {
      writeFiles(h.folder, { "greeting.txt": "Hello, pod.\n", "README.md": "# Pod\n\nSays hello.\n" });
    } }),
  ], {
    features: ["pull-requests"],
    options: { "pull-requests": { pullRequestsFolder: "", upstream: "", baseBranch: "", branchPrefix: "", authorName: "", authorEmail: "" } },
    before: (harnessed) => {
      h = harnessed;
      base = initRepository(h.folder);
    },
  });
  const folder = await realpath(h.folder);
  const record = join(recordsOf(h), "0001-add-a-greeting.md");
  assert.equal(h.lastToolResult().text, [
    "Pull request #1 created: Add a greeting",
    `Branch: 1-add-a-greeting, from main at ${base.slice(0, 7)}: 2 file(s) changed, +3 −0`,
    `Record: ${record}`,
    "The working folder is on that branch, with nothing left to commit.",
  ].join("\n"));
  assert.equal(git(h.folder, "symbolic-ref", "--short", "HEAD"), "1-add-a-greeting");
  assert.equal(git(h.folder, "status", "--porcelain"), "");
  assert.equal(git(h.folder, "rev-parse", "HEAD^"), base);
  assert.equal(git(h.folder, "log", "-1", "--format=%an <%ae>|%cn <%ce>|%s|%b"), "LittleWhale <agent@littlewhale.invalid>|LittleWhale <agent@littlewhale.invalid>|Add a greeting|The pod had no greeting.\n\nTested by reading it.");
  assert.equal(git(h.folder, "rev-parse", "main"), base);
  const front = frontOf(record);
  assert.deepEqual({ ...front, createdAt: undefined, updatedAt: undefined }, {
    number: 1, title: "Add a greeting", state: "open", branch: "1-add-a-greeting", base: "main", baseCommit: base, commit: git(h.folder, "rev-parse", "HEAD"),
    repository: folder, author: "LittleWhale <agent@littlewhale.invalid>", createdAt: undefined, updatedAt: undefined, files: ["README.md", "greeting.txt"], additions: 3, deletions: 0,
  });
  assert.match(readFileSync(record, "utf8"), /\n---\n\n# Add a greeting\n\nThe pod had no greeting\.\n\nTested by reading it\.\n\n## Files\n\n- README\.md \(\+2 −0\)\n- greeting\.txt \(\+1 −0\)\n$/);
  assert.match(readFileSync(join(recordsOf(h), "0001-add-a-greeting.diff"), "utf8"), /^diff --git a\/README\.md b\/README\.md\n[\s\S]*\+Hello, pod\.\n$/);
  assert.deepEqual(JSON.parse(readFileSync(join(recordsOf(h), "repository.json"), "utf8")), { path: folder, lastNumber: 1 });
});

test("pull_request_create without a body, or with a title of two lines, is refused", async (t) => {
  covers(t, "tool.pull_request_create:invalid-arguments");
  const h = await run(t, [call("pull_request_create", { title: "Add a greeting" }), call("pull_request_create", { title: "Add\na greeting", body: "x" })], { before: (h) => initRepository(h.folder) });
  const [body, title] = resultsOf(h);
  assert.match(body, /^Error: .*body/s);
  assert.equal(title, "Error: title must be one line; put the details in body.");
});

test("pull_request_create in a folder that is not a repository says so", async (t) => {
  covers(t, "tool.pull_request_create:failure");
  const h = await run(t, [call("pull_request_create", { title: "Add a greeting", body: "Why." })]);
  assert.equal(h.lastToolResult().text, "Error: The working folder is not a git repository, so there is nothing to make a pull request from.");
});

test("a branch that cannot be delivered to the upstream is an error that names it, and nothing is recorded", async (t) => {
  covers(t, "tool.pull_request_create:failure");
  const upstream = temporaryRepository(t, "Pod");
  git(upstream.path, "branch", "1-add-a-greeting");
  const h = await publish(t, ["Add a greeting"], {
    features: ["pull-requests"],
    options: { "pull-requests": { upstream: upstream.path } },
    before: (h) => initRepository(h.folder, null),
  });
  await h.send("Go.");
  assert.equal(h.lastToolResult().text, `Error: The pull request's branch 1-add-a-greeting could not be delivered to ${upstream.path}: it already has a branch 1-add-a-greeting. The branch is still in the working folder; no pull request was recorded. Tell the user.`);
  assert.equal(git(h.folder, "symbolic-ref", "--short", "HEAD"), "1-add-a-greeting");
  assert.equal(git(upstream.path, "rev-parse", "1-add-a-greeting"), upstream.head);
  assert.deepEqual(readdirSync(recordsOf(h, "Pod")), ["repository.json"]);
});

test("with an upstream, the branch is delivered into it, and its working tree and branches stay as they were", async (t) => {
  covers(t, "tool.pull_request_create:upstream", "pull-requests.upstream:set");
  const upstream = temporaryRepository(t, "Pod", { "README.md": "# Pod\n" });
  git(upstream.path, "branch", "other");
  writeFiles(upstream.path, { "README.md": "# Pod, being edited by a person\n" });
  const h = await publish(t, ["Add a greeting"], {
    features: ["pull-requests"],
    options: { "pull-requests": { upstream: upstream.path } },
    before: (h) => initRepository(h.folder, null),
  });
  await h.send("Go.");
  assert.match(h.lastToolResult().text, /^Pull request #1 created: Add a greeting\nBranch: 1-add-a-greeting, from main at /);
  const commit = git(h.folder, "rev-parse", "HEAD");
  assert.equal(git(upstream.path, "rev-parse", "refs/heads/1-add-a-greeting"), commit);
  assert.equal(git(upstream.path, "symbolic-ref", "--short", "HEAD"), "main");
  assert.equal(git(upstream.path, "rev-parse", "main"), upstream.head);
  assert.equal(git(upstream.path, "rev-parse", "other"), upstream.head);
  assert.equal(git(upstream.path, "status", "--porcelain"), "M README.md");
  assert.equal(readFileSync(join(upstream.path, "README.md"), "utf8"), "# Pod, being edited by a person\n");
  assert.equal(existsSync(join(upstream.path, "change-1.txt")), false);
  assert.equal(frontOf(join(recordsOf(h, "Pod"), "0001-add-a-greeting.md")).repository, upstream.path);
});

test("a second pull request gets the next number and a branch of its own, both named with the prefix", async (t) => {
  covers(t, "tool.pull_request_create:numbering", "pull-requests.branchPrefix:set");
  const h = await publish(t, ["Add a greeting", "Add a farewell"], { features: ["pull-requests"], options: { "pull-requests": { branchPrefix: "improve/" } } });
  await h.send("Go.");
  const results = resultsOf(h);
  assert.match(results[1], /^Pull request #1 created: Add a greeting\nBranch: improve\/1-add-a-greeting, /);
  assert.match(results[2], /^Ready for a new change in env\.\n.*\nStashed: nothing\nOpen pull requests: 1$/s);
  assert.match(results[3], /^Pull request #2 created: Add a farewell\nBranch: improve\/2-add-a-farewell, /);
  assert.equal(git(h.folder, "rev-parse", "improve/2-add-a-farewell^"), git(h.folder, "rev-parse", "main"));
  assert.deepEqual(git(h.folder, "diff", "--name-only", "main", "improve/2-add-a-farewell").split("\n"), ["change-2.txt"]);
  assert.deepEqual(readdirSync(recordsOf(h)).sort(), ["0001-add-a-greeting.diff", "0001-add-a-greeting.md", "0002-add-a-farewell.diff", "0002-add-a-farewell.md", "repository.json"]);
});

test("pull_request_create with nothing changed refuses to publish", async (t) => {
  covers(t, "tool.pull_request_create:nothing");
  const h = await run(t, [call("pull_request_start"), call("pull_request_create", { title: "Add a greeting", body: "Why." })], { before: (h) => initRepository(h.folder) });
  assert.equal(h.lastToolResult().text, "Error: There is nothing to publish: the working folder is the same as main. Make the change first.");
  assert.equal(existsSync(recordsOf(h)), false);
});

test("ignored files and the .littlewhale folder are not published, and a title with shell and git syntax is only text", async (t) => {
  covers(t, "tool.pull_request_create:boundary");
  const title = "--upload-pack=x; rm -rf ~ $(touch pwned) `id`";
  let h;
  h = await run(t, [
    call("pull_request_start"),
    call("pull_request_create", { title, body: "-m --amend\n# not a comment" }, { until: async () => writeFiles(h.folder, { "debug.log": "noise\n", ".littlewhale/state.json": "{}\n", "fix.txt": "fixed\n" }) }),
  ], { before: (harnessed) => { h = harnessed; initRepository(h.folder, { "README.md": "# Pod\n", ".gitignore": "*.log\n" }); } });
  assert.match(h.lastToolResult().text, /^Pull request #1 created: --upload-pack=x; rm -rf ~ \$\(touch pwned\) `id`\nBranch: 1-upload-pack-x-rm-rf-touch-pwned-id, /);
  assert.equal(git(h.folder, "log", "-1", "--format=%s|%b"), `${title}|-m --amend\n# not a comment`);
  assert.deepEqual(git(h.folder, "show", "--name-only", "--format=", "HEAD").split("\n"), ["fix.txt"]);
  assert.equal(existsSync(join(h.folder, "pwned")), false);
  assert.equal(existsSync(join(dirname(h.folder), "pwned")), false);
});

test("in a repository that ignores the .littlewhale folder, a change is stashed and one is published, without it", async (t) => {
  covers(t, "tool.pull_request_create:boundary");
  let h;
  h = await run(t, [
    call("pull_request_start"),
    call("pull_request_create", { title: "Add a fix", body: "Why." }, { until: async () => writeFiles(h.folder, { ".littlewhale/state.json": "{}\n", "fix.txt": "fixed\n" }) }),
  ], {
    before: (harnessed) => {
      h = harnessed;
      initRepository(h.folder);
      // What a client that prepares a working copy does, so that the engine's folder never shows as a change.
      writeFiles(h.folder, { ".git/info/exclude": ".littlewhale/\n", ".littlewhale/notes.md": "kept\n", "draft.txt": "half done\n" });
    },
  });
  const [started, created] = resultsOf(h);
  assert.match(started, /\nStashed: 1 file\(s\), as "littlewhale: before a new change /);
  assert.match(created, /^Pull request #1 created: Add a fix\n/);
  assert.deepEqual(git(h.folder, "show", "--name-only", "--format=", "HEAD").split("\n"), ["fix.txt"]);
  assert.equal(readFileSync(join(h.folder, ".littlewhale/notes.md"), "utf8"), "kept\n");
});

test("pull_request_list lists the open pull requests under the notice that they are other agents' words", async (t) => {
  covers(t, "tool.pull_request_list:valid");
  const h = await publish(t, ["Add a greeting"], { extra: [call("pull_request_list")] });
  await h.send("Go.");
  assert.equal(h.lastToolResult().text, [
    CONTENT_NOTICE,
    "",
    "Open pull requests of env: 1",
    "",
    "#1 Add a greeting",
    `  branch 1-add-a-greeting into main, created ${frontOf(join(recordsOf(h), "0001-add-a-greeting.md")).createdAt.slice(0, 10)}`,
    "  Files (1): change-1.txt",
    "  Description: Why Add a greeting.",
  ].join("\n"));
});

test("pull_request_list with a state it does not know is refused", async (t) => {
  covers(t, "tool.pull_request_list:invalid-arguments");
  const h = await run(t, [call("pull_request_list", { state: "draft" })], { before: (h) => initRepository(h.folder) });
  assert.match(h.lastToolResult().text, /^Error: .*state/s);
});

test("pull_request_list in a folder that is not a repository says so", async (t) => {
  covers(t, "tool.pull_request_list:failure");
  const h = await run(t, [call("pull_request_list")]);
  assert.equal(h.lastToolResult().text, "Error: The working folder is not a git repository, so there is nothing to make a pull request from.");
});

test("pull_request_list lists merged, closed, or every pull request", async (t) => {
  covers(t, "tool.pull_request_list:state");
  let h;
  const merge = { until: async () => {
    git(h.folder, "checkout", "--quiet", "main");
    git(h.folder, "merge", "--quiet", "--no-ff", "-m", "Merge 1", "1-add-a-greeting");
  } };
  h = await publish(t, ["Add a greeting", "Add a farewell"], { extra: [call("pull_request_list", { state: "merged" }, merge), call("pull_request_list", { state: "closed" }), call("pull_request_list", { state: "all" })] });
  await h.send("Go.");
  const [merged, closed, all] = resultsOf(h).slice(-3);
  assert.match(merged, /\nMerged pull requests of env: 1\n\n#1 Add a greeting\n/);
  assert.equal(closed, "Closed pull requests of env: none");
  assert.match(all, /\nPull requests of env: 2\n\n#2 Add a farewell \(open\)\n[\s\S]*\n\n#1 Add a greeting \(merged\)\n/);
});

test("states follow git: a merged branch reads merged, a deleted one closed, a squash-merged one merged", async (t) => {
  covers(t, "tool.pull_request_list:refresh", "pull-requests#states-follow-git");
  let h;
  const review = { until: async () => {
    git(h.folder, "checkout", "--quiet", "main");
    git(h.folder, "merge", "--quiet", "--no-ff", "-m", "Merge 1", "1-add-a-greeting");
    git(h.folder, "branch", "-D", "2-add-a-farewell");
    git(h.folder, "merge", "--quiet", "--squash", "3-add-a-song");
    git(h.folder, "commit", "--quiet", "-m", "Add a song (squashed)");
    git(h.folder, "branch", "-D", "3-add-a-song");
  } };
  h = await publish(t, ["Add a greeting", "Add a farewell", "Add a song"], { extra: [call("pull_request_list", { state: "all" }, review)] });
  await h.send("Go.");
  const text = h.lastToolResult().text;
  assert.match(text, /\n#3 Add a song \(merged\)\n[\s\S]*\n#2 Add a farewell \(closed\)\n[\s\S]*\n#1 Add a greeting \(merged\)\n/);
  assert.equal(frontOf(join(recordsOf(h), "0002-add-a-farewell.md")).state, "closed");
  assert.equal(frontOf(join(recordsOf(h), "0003-add-a-song.md")).state, "merged");
});

test("pull_request_read gives a pull request's record, description, files, and diff", async (t) => {
  covers(t, "tool.pull_request_read:valid");
  const h = await publish(t, ["Add a greeting"], { extra: [call("pull_request_read", { number: 1 })] });
  await h.send("Go.");
  const text = h.lastToolResult().text;
  assert.ok(text.startsWith(`${CONTENT_NOTICE}\n\nPull request #1: Add a greeting\nState: open\nBranch: 1-add-a-greeting into main\n`), text);
  assert.match(text, /\nDescription:\nWhy Add a greeting\.\n\nFiles:\n- change-1\.txt \(\+1 −0\)\n\nDiff:\ndiff --git a\/change-1\.txt b\/change-1\.txt\n[\s\S]*\n\+Change 1$/);
});

test("pull_request_read without a number, or with one that is no number, is refused", async (t) => {
  covers(t, "tool.pull_request_read:invalid-arguments");
  const h = await run(t, [call("pull_request_read", {}), call("pull_request_read", { number: "first" })], { before: (h) => initRepository(h.folder) });
  for (const text of resultsOf(h)) assert.match(text, /^Error: .*number/s);
});

test("pull_request_read of a number no pull request has names the numbers there are", async (t) => {
  covers(t, "tool.pull_request_read:failure");
  const h = await publish(t, ["Add a greeting"], { extra: [call("pull_request_read", { number: 9 })] });
  await h.send("Go.");
  assert.equal(h.lastToolResult().text, "Error: There is no pull request #9. The pull requests are #1.");
});

test("pull_request_read cuts a long diff at a line end and says how much was left out", async (t) => {
  covers(t, "tool.pull_request_read:limits");
  const big = Array.from({ length: 2000 }, (_, index) => `line ${index} of a long file`).join("\n");
  const h = await publish(t, ["Add a long file"], { files: () => ({ "long.txt": `${big}\n` }), extra: [call("pull_request_read", { number: 1 })] });
  await h.send("Go.");
  const diff = h.lastToolResult().text.split("\nDiff:\n")[1];
  const note = /\n\[(\d+) more characters of the diff were left out\. Read the whole change with git show 1-add-a-long-file\.\]$/.exec(diff);
  assert.ok(note, diff.slice(-300));
  assert.ok(diff.slice(0, note.index).length <= 12_000);
  assert.match(diff.slice(0, note.index), /\+line \d+ of a long file$/);
});

test("the tools are not offered when git is not on the PATH", async (t) => {
  covers(t, "tool.pull_request_start:unavailable", "tool.pull_request_list:unavailable", "tool.pull_request_read:unavailable", "tool.pull_request_create:unavailable");
  const path = process.env.PATH;
  process.env.PATH = dirname(process.execPath);
  let h;
  try {
    h = await harness(t, { agents: [{ tools: [...TOOLS, "read"] }], script: [say("Done.")] });
  } finally {
    process.env.PATH = path;
  }
  await h.send("Hello.");
  assert.deepEqual(toolNames(h.requests()[0]), ["read"]);
  assert.deepEqual(h.node.notes, TOOLS.map((id) => `The tool ${id} is not offered to Lead: it needs the program git, and this machine has none on its PATH.`));
});

test("pull_request_create keeps the base pull_request_start chose, though the upstream checked out another branch meanwhile", async (t) => {
  covers(t, "tool.pull_request_create:upstream");
  const upstream = temporaryRepository(t, "Pod");
  git(upstream.path, "branch", "feature-x");
  for (const index of [1, 2, 3]) commitFiles(upstream.path, { [`main-${index}.txt`]: `${index}\n` }, `Main ${index}`);
  const mainHead = git(upstream.path, "rev-parse", "main");
  let h;
  h = await run(t, [
    call("pull_request_start"),
    call("pull_request_create", { title: "Fix it", body: "Why." }, { until: async () => {
      writeFiles(h.folder, { "fix.txt": "fixed\n" });
      git(upstream.path, "checkout", "--quiet", "feature-x");
    } }),
  ], { features: ["pull-requests"], options: { "pull-requests": { upstream: upstream.path } }, before: (harnessed) => { h = harnessed; initRepository(h.folder, null); } });
  assert.match(h.lastToolResult().text, new RegExp(`^Pull request #1 created: Fix it\\nBranch: 1-fix-it, from main at ${mainHead.slice(0, 7)}: 1 file\\(s\\) changed, \\+1 −0\\n`));
  assert.deepEqual(git(h.folder, "show", "--name-only", "--format=", "HEAD").split("\n"), ["fix.txt"]);
  assert.equal(git(h.folder, "rev-parse", "HEAD^"), mainHead);
  assert.equal(frontOf(join(recordsOf(h, "Pod"), "0001-fix-it.md")).base, "main");
});

test("with an upstream checked out on a branch other than main, changes start from that branch", async (t) => {
  covers(t, "tool.pull_request_start:upstream");
  const upstream = temporaryRepository(t, "Pod");
  git(upstream.path, "checkout", "--quiet", "-b", "develop");
  const head = commitFiles(upstream.path, { "dev.txt": "dev\n" }, "Develop work");
  const h = await run(t, [call("pull_request_start")], { features: ["pull-requests"], options: { "pull-requests": { upstream: upstream.path } }, before: (h) => initRepository(h.folder, null) });
  assert.equal(h.lastToolResult().text, `Ready for a new change in Pod.\nCommit: ${head.slice(0, 7)} Develop work (branch develop)\nStashed: nothing\nOpen pull requests: 0`);
});

test("an upstream on no branch is named as such, with the branches it has", async (t) => {
  covers(t, "tool.pull_request_start:boundary");
  const upstream = temporaryRepository(t, "Pod");
  git(upstream.path, "checkout", "--quiet", "--detach");
  const h = await run(t, [call("pull_request_start")], { features: ["pull-requests"], options: { "pull-requests": { upstream: upstream.path } }, before: (h) => initRepository(h.folder, null) });
  assert.equal(h.lastToolResult().text, `Error: The upstream ${upstream.path} is on no branch (a detached HEAD), so there is no branch to start changes from. Its branches are: main. Tell the user to set baseBranch in the harness's Pull requests options to one of them.`);
});

test("a branch deleted in the upstream, and one made where its name was, do not break the next start", async (t) => {
  covers(t, "tool.pull_request_start:upstream");
  const upstream = temporaryRepository(t, "Pod");
  git(upstream.path, "branch", "feature");
  const swap = { until: async () => {
    git(upstream.path, "branch", "-D", "feature");
    git(upstream.path, "branch", "feature/a");
  } };
  const h = await run(t, [call("pull_request_start"), call("pull_request_start", {}, swap)], { features: ["pull-requests"], options: { "pull-requests": { upstream: upstream.path } }, before: (h) => initRepository(h.folder, null) });
  assert.match(h.lastToolResult().text, /^Ready for a new change in Pod\.\n/);
  assert.equal(gitOk(h.folder, "rev-parse", "--verify", "refs/remotes/upstream/feature/a"), true);
});

test("a repository with master and no main starts changes from master", async (t) => {
  covers(t, "tool.pull_request_start:valid");
  let head;
  const h = await run(t, [call("pull_request_start")], { before: (h) => {
    head = initRepository(h.folder);
    git(h.folder, "branch", "-m", "main", "master");
  } });
  assert.equal(h.lastToolResult().text, `Ready for a new change in env.\nCommit: ${head.slice(0, 7)} Initial commit (branch master)\nStashed: nothing\nOpen pull requests: 0`);
});

test("in a repository with neither main nor master, the checked-out branch is the base from start to create and the next start", async (t) => {
  covers(t, "tool.pull_request_create:valid");
  let head;
  const h = await publish(t, ["Add a", "Add b"], { before: (h) => {
    head = initRepository(h.folder);
    git(h.folder, "branch", "-m", "main", "trunk");
  } });
  await h.send("Go.");
  const results = resultsOf(h);
  assert.match(results[0], /\(branch trunk\)\n/);
  assert.match(results[1], new RegExp(`^Pull request #1 created: Add a\\nBranch: 1-add-a, from trunk at ${head.slice(0, 7)}:`));
  assert.match(results[2], /\(branch trunk\)\n/);
  assert.match(results[3], /^Pull request #2 created: Add b\nBranch: 2-add-b, from trunk at /);
  assert.equal(git(h.folder, "rev-parse", "2-add-b^"), head);
});

test("a .git/info/exclude that links outside the working folder is left alone, and .littlewhale is still not published", async (t) => {
  covers(t, "tool.pull_request_create:boundary");
  let h;
  let target;
  h = await run(t, [
    call("pull_request_start"),
    call("pull_request_create", { title: "Fix it", body: "Why." }, { until: async () => writeFiles(h.folder, { ".littlewhale/state.json": "{}\n", "fix.txt": "fixed\n" }) }),
  ], { before: (harnessed) => {
    h = harnessed;
    initRepository(h.folder);
    target = join(h.root, "outside.txt");
    writeFileSync(target, "kept\n");
    rmSync(join(h.folder, ".git/info"), { recursive: true, force: true });
    mkdirSync(join(h.folder, ".git/info"));
    symlinkSync(target, join(h.folder, ".git/info/exclude"));
  } });
  assert.match(h.lastToolResult().text, /^Pull request #1 created: Fix it\n/);
  assert.equal(readFileSync(target, "utf8"), "kept\n");
  assert.deepEqual(git(h.folder, "show", "--name-only", "--format=", "HEAD").split("\n"), ["fix.txt"]);
});

test("a repository without .git/info is prepared and published", async (t) => {
  covers(t, "tool.pull_request_start:valid");
  const h = await run(t, [call("pull_request_start")], { before: (h) => {
    initRepository(h.folder);
    rmSync(join(h.folder, ".git/info"), { recursive: true, force: true });
  } });
  assert.match(h.lastToolResult().text, /^Ready for a new change in env\.\n/);
});

test("a patch longer than the record keeps is cut in the record, and the pull request is created", async (t) => {
  covers(t, "tool.pull_request_create:limits");
  const line = `${"x".repeat(99)}\n`;
  const h = await publish(t, ["Add a big file"], { files: () => ({ "big.txt": line.repeat(Math.ceil((17 * 1024 * 1024) / line.length)) }) });
  await h.send("Go.");
  assert.match(h.lastToolResult().text, /^Pull request #1 created: Add a big file\n/);
  const diff = readFileSync(join(recordsOf(h), "0001-add-a-big-file.diff"), "utf8");
  assert.ok(Buffer.byteLength(diff) <= MAX_DIFF_BYTES + DIFF_CUT_LINE.length + 1);
  assert.equal(diff.split("\n").at(-2), DIFF_CUT_LINE);
});

test("a branch left in the working folder by a create that did not finish does not block the next create", async (t) => {
  covers(t, "tool.pull_request_create:numbering");
  const h = await publish(t, ["Add a greeting"], { before: (h) => {
    initRepository(h.folder);
    git(h.folder, "branch", "1-add-a-greeting");
  } });
  await h.send("Go.");
  assert.match(h.lastToolResult().text, /^Pull request #2 created: Add a greeting\nBranch: 2-add-a-greeting, /);
});

test("a second pull_request_create with no new change is refused, and names the pull request it already is", async (t) => {
  covers(t, "tool.pull_request_create:nothing");
  const h = await publish(t, ["Add a greeting"], { extra: [call("pull_request_create", { title: "Add a greeting", body: "Why." })] });
  await h.send("Go.");
  assert.equal(h.lastToolResult().text, "Error: This change is already pull request #1 (branch 1-add-a-greeting). Call pull_request_start before you make a new change.");
  assert.deepEqual(readdirSync(recordsOf(h)).sort(), ["0001-add-a-greeting.diff", "0001-add-a-greeting.md", "repository.json"]);
});

test("pull_request_create in a repository with no commit yet says to call pull_request_start first", async (t) => {
  covers(t, "tool.pull_request_create:failure");
  const h = await run(t, [call("pull_request_create", { title: "Fix it", body: "Why." })], { before: (h) => {
    initRepository(h.folder, null);
    writeFiles(h.folder, { "fix.txt": "fixed\n" });
  } });
  assert.equal(h.lastToolResult().text, "Error: The working folder has no commit yet. Call pull_request_start first, then make the change.");
});

test("pull_request_start in a repository with no commit yet refuses to drop files it cannot stash", async (t) => {
  covers(t, "tool.pull_request_start:failure");
  const upstream = temporaryRepository(t, "Pod");
  const h = await run(t, [call("pull_request_start")], { features: ["pull-requests"], options: { "pull-requests": { upstream: upstream.path } }, before: (h) => {
    initRepository(h.folder, null);
    writeFiles(h.folder, { "leftover.txt": "left\n" });
  } });
  assert.equal(h.lastToolResult().text, "Error: The working folder has no commit yet, so its 1 uncommitted file(s) cannot be stashed. Tell the user to commit or remove them.");
  assert.equal(existsSync(join(h.folder, "leftover.txt")), true);
});

test("a working folder whose .git is not a repository of its own is refused, and the repository around it is untouched", async (t) => {
  covers(t, "tool.pull_request_start:failure");
  const h = await run(t, [call("pull_request_start")], { before: (h) => {
    git(h.root, "init", "--quiet", "-b", "main");
    writeFiles(h.root, { "outer.txt": "outer\n" });
    git(h.root, "add", "outer.txt");
    git(h.root, "commit", "--quiet", "-m", "Outer");
    writeFiles(h.root, { "outer.txt": "outer, changed\n" });
    mkdirSync(join(h.folder, ".git"));
  } });
  assert.equal(h.lastToolResult().text, "Error: The working folder is not a git repository, so there is nothing to make a pull request from.");
  assert.equal(git(h.root, "stash", "list"), "");
  assert.equal(git(h.root, "symbolic-ref", "--short", "HEAD"), "main");
});
