// The pull-requests feature's options through the public API, on the scripted model: the folder records are kept
// in, the base branch, and the commits' author. The upstream and the branch prefix are tested with the family's
// tools (engine/tools/pull-requests/e2e), whose classes they share a test with.
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readdirSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { call, covers, harness, say, test } from "../../../testing/index.mjs";
import { commitFiles, git, initRepository, writeFiles } from "../../../tools/pull-requests/e2e/repo.mjs";

/** A harness whose lead starts a change, writes a file, and publishes it, under the feature's options. */
async function publish(t, options, before = (h) => initRepository(h.folder)) {
  let h;
  h = await harness(t, {
    features: ["pull-requests"],
    options: { "pull-requests": options },
    agents: [{ tools: ["pull_request_start", "pull_request_create"] }],
    script: [
      call("pull_request_start"),
      call("pull_request_create", { title: "Add a greeting", body: "Why." }, { until: async () => writeFiles(h.folder, { "greeting.txt": "Hello.\n" }) }),
      say("Done."),
    ],
  });
  before(h);
  await h.send("Publish a greeting.");
  return h;
}

test("records are kept in the folder the option names", async (t) => {
  covers(t, "pull-requests.pullRequestsFolder:set");
  const folder = realpathSync(mkdtempSync(join(tmpdir(), "lw-pr-records-")));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const h = await publish(t, { pullRequestsFolder: join(folder, "reviews") });
  assert.match(h.lastToolResult().text, new RegExp(`\\nRecord: ${join(folder, "reviews", "env", "0001-add-a-greeting.md").replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\n`));
  assert.deepEqual(readdirSync(join(folder, "reviews", "env")).sort(), ["0001-add-a-greeting.diff", "0001-add-a-greeting.md", "repository.json"]);
  assert.equal(existsSync(join(h.home, "pull-requests")), false);
});

test("changes start from the base branch the option names, and the pull request goes into it", async (t) => {
  covers(t, "pull-requests.baseBranch:set");
  let release;
  const h = await publish(t, { baseBranch: "release" }, (h) => {
    initRepository(h.folder);
    git(h.folder, "checkout", "--quiet", "-b", "release");
    release = commitFiles(h.folder, { "VERSION": "1.0\n" }, "Release 1.0");
    git(h.folder, "checkout", "--quiet", "main");
  });
  assert.match(h.lastToolResult().text, new RegExp(`\\nBranch: 1-add-a-greeting, from release at ${release.slice(0, 7)}: 1 file\\(s\\) changed, \\+1 −0\\n`));
  assert.equal(git(h.folder, "rev-parse", "HEAD^"), release);
});

test("the commit's author and committer are the ones the options name", async (t) => {
  covers(t, "pull-requests.authorName:set", "pull-requests.authorEmail:set");
  const h = await publish(t, { authorName: "Orca Reviewer", authorEmail: "orca@pod.invalid" });
  assert.match(h.lastToolResult().text, /^Pull request #1 created/);
  assert.equal(git(h.folder, "log", "-1", "--format=%an <%ae>|%cn <%ce>"), "Orca Reviewer <orca@pod.invalid>|Orca Reviewer <orca@pod.invalid>");
});
