// The repos family on a live small model: asked in plain words, the model clones a repository named by GitHub
// shorthand (pointed at a git server on the loopback interface), and gives an overview of a folder, unaided. Runs
// with LITTLEWHALE_E2E=live or all, and is skipped without an OpenRouter key.
import assert from "node:assert/strict";
import { covers, liveHarness, liveTest } from "../../../testing/index.mjs";
import { GITHUB_BASE_ENV } from "../repository.mjs";
import { startGitServer } from "./git-server.mjs";

const PROMPT = "You are a helpful assistant who researches code with your tools.";

/** The names of the tools the lead called, in order. */
const called = (h) => h.sessionEvents().filter((event) => event.type === "tool/call").map((event) => event.data.name);

liveTest("a live small model asked to clone a GitHub repository clones it with repo_clone", async (t, live) => {
  covers(t, "tool.repo_clone:live");
  const server = await startGitServer(t, { "whales/pod": { "README.md": "The pod has seven orcas.\n" } });
  const before = process.env[GITHUB_BASE_ENV];
  process.env[GITHUB_BASE_ENV] = server.url;
  let h;
  try {
    h = await liveHarness(t, { agents: [{ tools: ["repo_clone", "read"], prompt: PROMPT }] }, live);
  } finally {
    if (before === undefined) delete process.env[GITHUB_BASE_ENV];
    else process.env[GITHUB_BASE_ENV] = before;
  }
  const answer = await h.send("Clone the GitHub repository whales/pod and tell me how many orcas its README says the pod has.");
  assert.equal(answer.error, false, answer.text);
  assert.ok(called(h).includes("repo_clone"), `the model called ${called(h).join(", ") || "no tool"}`);
  assert.ok(Object.keys(await h.files()).some((path) => path.endsWith("whales/pod/README.md")));
});

liveTest("a live small model asked to summarize a project's layout uses repo_overview", async (t, live) => {
  covers(t, "tool.repo_overview:live");
  const files = { "site/package.json": JSON.stringify({ name: "site", main: "server.js" }), "site/server.js": "", "site/pnpm-lock.yaml": "" };
  const h = await liveHarness(t, { agents: [{ tools: ["repo_overview"], prompt: PROMPT }], files }, live);
  const answer = await h.send("Give me an overview of the project in the folder site: which package manager does it use?");
  assert.equal(answer.error, false, answer.text);
  assert.ok(called(h).includes("repo_overview"), `the model called ${called(h).join(", ") || "no tool"}`);
});
