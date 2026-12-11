// The repos family through the public API: cloning from a git server on the loopback interface (git-server.mjs),
// reusing, refreshing, and branching a clone, the errors each tool reports, the network-egress feature's rules for
// a clone, the environment's boundary for an overview, and a machine without git.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { realpath } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { call, covers, harness, say, test, toolNames, toolResults } from "../../../testing/index.mjs";
import { startGitServer } from "./git-server.mjs";

/** Each tool result the lead's model read, in order. */
const resultsOf = (h) => h.requests().slice(1).map((request) => toolResults(request).at(-1).text);

/** A harness whose lead has both tools, makes the calls given, then answers. */
function run(t, steps, spec = {}) {
  return harness(t, { agents: [{ tools: ["repo_clone", "repo_overview"] }], script: [...steps, say("Done.")], ...spec });
}

const POD = { "README.md": "# Orca pod\n", "package.json": JSON.stringify({ name: "orca", main: "index.js" }), "index.js": "module.exports = 1;\n", "package-lock.json": "{}" };

test("repo_clone clones a repository into the environment's cache, where the agent's file tools can read it", async (t) => {
  covers(t, "tool.repo_clone:valid");
  const server = await startGitServer(t, { "pods/orca": POD });
  const h = await run(t, [call("repo_clone", { repository: `${server.url}/pods/orca.git` })]);
  await h.send("Clone it.");
  const folder = await realpath(h.folder);
  const local = join(folder, ".littlewhale/repos/127.0.0.1", String(server.port), "pods/orca");
  assert.equal(h.lastToolResult().text, `Repository ready: 127.0.0.1:${server.port}/pods/orca\nStatus: cloned\nLocal path: ${local}\nBranch: main\nHEAD: ${server.head("pods/orca")}`);
  assert.equal((await h.files())[`.littlewhale/repos/127.0.0.1/${server.port}/pods/orca/README.md`], "# Orca pod\n");
});

test("a clone is reused as cached, and a refresh fetches the remote's newest commit", async (t) => {
  covers(t, "tool.repo_clone:refresh");
  const server = await startGitServer(t, { "pods/orca": POD });
  const repository = `${server.url}/pods/orca.git`;
  const first = server.head("pods/orca");
  let second;
  const h = await run(t, [
    call("repo_clone", { repository }),
    call("repo_clone", { repository }, { until: async () => { second = server.commit("pods/orca", { "NEWS.md": "calf born\n" }); } }),
    call("repo_clone", { repository, refresh: true }),
  ]);
  await h.send("Clone, then refresh.");
  const [, cached, refreshed] = resultsOf(h);
  assert.match(cached, /Status: cached/);
  assert.match(cached, new RegExp(`HEAD: ${first}$`));
  assert.match(refreshed, /Status: refreshed/);
  assert.match(refreshed, new RegExp(`HEAD: ${second}$`));
  assert.equal((await h.files())[`.littlewhale/repos/127.0.0.1/${server.port}/pods/orca/NEWS.md`], "calf born\n");
});

test("a clone of a branch is kept in a folder of its own, named with the branch", async (t) => {
  covers(t, "tool.repo_clone:branch");
  const server = await startGitServer(t, { "pods/orca": POD });
  const h = await run(t, [call("repo_clone", { repository: `${server.url}/pods/orca.git`, branch: "main" })]);
  await h.send("Clone main.");
  assert.match(h.lastToolResult().text, new RegExp(`Local path: .*/\\.littlewhale/repos/127\\.0\\.0\\.1/${server.port}/pods/orca@main\\nBranch: main`));
});

test("repo_clone without a repository, or with a branch git could misread, is refused", async (t) => {
  covers(t, "tool.repo_clone:invalid-arguments");
  const h = await run(t, [call("repo_clone", { branch: "main" }), call("repo_clone", { repository: "a/b", branch: "--upload-pack=x" })]);
  await h.send("Clone.");
  const [missing, branch] = resultsOf(h);
  assert.match(missing, /^Error: .*repository/s);
  assert.equal(branch, "Error: Branch must contain only alphanumeric characters, /, _, ., and -, and cannot start with - or contain ..");
});

test("a repository git cannot clone fails with git's words, and a local file repository is refused", async (t) => {
  covers(t, "tool.repo_clone:failure");
  const server = await startGitServer(t, { "pods/orca": POD });
  const h = await run(t, [call("repo_clone", { repository: `${server.url}/pods/none.git` }), call("repo_clone", { repository: "file:///tmp/pod.git" }), call("repo_clone", { repository: "orca" })]);
  await h.send("Clone.");
  const [missing, local, bare] = resultsOf(h);
  assert.match(missing, /^Error: .*(not found|repository|404)/is);
  assert.equal(local, "Error: Local file repositories are not supported");
  assert.equal(bare, "Error: Repository must be a git URL, host/path reference, or GitHub owner/repo shorthand");
});

test("a remote whose host the website policy blocks is not cloned", async (t) => {
  covers(t, "tool.repo_clone:boundary");
  const server = await startGitServer(t, { "pods/orca": POD });
  const h = await run(t, [call("repo_clone", { repository: `http://localhost:${server.port}/pods/orca.git` })], {
    features: ["network-egress"],
    options: { "network-egress": { websiteBlockedDomains: ["localhost"] } },
  });
  await h.send("Clone.");
  assert.equal(h.lastToolResult().text, "Error: Blocked: website access policy disallows localhost.");
  assert.equal(Object.keys(await h.files()).some((path) => path.startsWith(".littlewhale/repos/localhost")), false);
});

test("an agent whose network is denied is not offered repo_clone", async (t) => {
  covers(t, "tool.repo_clone:boundary");
  const h = await run(t, [], { features: ["network-egress"], options: { "network-egress": { shellNetwork: "deny" } } });
  await h.send("Hello.");
  assert.deepEqual(toolNames(h.requests()[0]), ["repo_overview"]);
  assert.ok(h.node.notes.includes("The tool repo_clone is not offered to Lead: its network is denied (network-egress shellNetwork is deny)."), h.node.notes.join("\n"));
});

test("under the OS sandbox and public-only egress, a clone from a loopback address does not get through", { skip: process.platform !== "darwin" && "the shell's network is tested on macOS, under Seatbelt" }, async (t) => {
  covers(t, "tool.repo_clone:boundary");
  const server = await startGitServer(t, { "pods/orca": POD });
  const h = await run(t, [call("repo_clone", { repository: `${server.url}/pods/orca.git` })], {
    features: ["os-sandbox", "network-egress"],
    options: { "os-sandbox": { sandbox: "os-required" }, "network-egress": { shellNetwork: "public-only" } },
  });
  await h.send("Clone.");
  const result = h.lastToolResult();
  assert.equal(result.error, true);
  assert.match(result.text, /^Error: .*(403|Failed to connect|Couldn't connect|refused|not permitted)/is);
  assert.equal(Object.keys(await h.files()).some((path) => path.endsWith("pods/orca/README.md")), false);
});

test("repo_clone is not offered when git is not on the PATH", async (t) => {
  covers(t, "tool.repo_clone:unavailable");
  const path = process.env.PATH;
  process.env.PATH = dirname(process.execPath);
  let h;
  try {
    h = await harness(t, { agents: [{ tools: ["repo_clone", "repo_overview"] }], script: [say("Done.")] });
  } finally {
    process.env.PATH = path;
  }
  await h.send("Hello.");
  assert.deepEqual(toolNames(h.requests()[0]), ["repo_overview"]);
  assert.deepEqual(h.node.notes, ["The tool repo_clone is not offered to Lead: it needs the program git, and this machine has none on its PATH."]);
});

test("repo_overview of a folder names its ecosystems, package manager, entrypoints, and structure", async (t) => {
  covers(t, "tool.repo_overview:valid");
  const h = await run(t, [call("repo_overview", { path: "app", depth: 2 })], { files: Object.fromEntries([...Object.entries(POD), ["src/lib/deep.js", ""], ["node_modules/x/y.js", ""]].map(([path, text]) => [`app/${path}`, text])) });
  await h.send("Look at app.");
  const folder = await realpath(h.folder);
  assert.equal(h.lastToolResult().text, [
    `Path: ${join(folder, "app")}`,
    "Ecosystems: Node.js",
    "Package manager: npm",
    "Dependency files: package.json, package-lock.json",
    "Likely entrypoints:",
    "- main: index.js",
    "- file: index.js",
    "- file: src/index.ts",
    "- file: src/index.tsx",
    "- file: src/index.js",
    "- file: src/main.ts",
    "- file: src/main.js",
    "Top-level structure:",
    "src/",
    "  lib/",
    "index.js",
    "package-lock.json",
    "package.json",
    "README.md",
  ].join("\n").replace(/Branch: .*\n|HEAD: .*\n/g, ""));
});

test("repo_overview of a cloned repository, named as it was cloned, reports its branch and HEAD", async (t) => {
  covers(t, "tool.repo_overview:repository");
  const server = await startGitServer(t, { "pods/orca": POD });
  const repository = `${server.url}/pods/orca.git`;
  const h = await run(t, [call("repo_clone", { repository }), call("repo_overview", { repository, depth: 1 })]);
  await h.send("Clone and look.");
  const [, overview] = resultsOf(h);
  assert.match(overview, new RegExp(`^Path: .*/\\.littlewhale/repos/127\\.0\\.0\\.1/${server.port}/pods/orca\\nRepository: 127\\.0\\.0\\.1:${server.port}/pods/orca\\nBranch: main\\nHEAD: ${server.head("pods/orca")}\\n`));
  assert.match(overview, /Top-level structure:\nindex\.js\npackage-lock\.json\npackage\.json\nREADME\.md$/);
});

test("repo_overview without a repository or a path, or with a depth that is no number, is refused", async (t) => {
  covers(t, "tool.repo_overview:invalid-arguments");
  const h = await run(t, [call("repo_overview", {}), call("repo_overview", { path: ".", depth: "deep" })]);
  await h.send("Look.");
  const [neither, depth] = resultsOf(h);
  assert.equal(neither, "Error: Either repository or path is required");
  assert.match(depth, /^Error: .*depth/s);
});

test("repo_overview of a repository not cloned, a missing folder, or a file says which", async (t) => {
  covers(t, "tool.repo_overview:failure");
  const h = await run(t, [call("repo_overview", { repository: "whales/pod" }), call("repo_overview", { path: "nowhere" }), call("repo_overview", { path: "a.txt" })], { files: { "a.txt": "x" } });
  await h.send("Look.");
  const folder = await realpath(h.folder);
  assert.deepEqual(resultsOf(h), [
    "Error: Repository is not cloned: whales/pod. Use repo_clone first.",
    `Error: Directory not found: ${join(folder, "nowhere")}`,
    `Error: Path is not a directory: ${join(folder, "a.txt")}`,
  ]);
});

test("repo_overview of a folder outside the environment is refused by the environment feature", async (t) => {
  covers(t, "tool.repo_overview:boundary");
  const away = mkdtempSync(join(tmpdir(), "lw-repos-away-"));
  t.after(() => rmSync(away, { recursive: true, force: true }));
  writeFileSync(join(away, "secret.txt"), "far");
  const h = await run(t, [call("repo_overview", { path: away })], { features: ["environment"] });
  await h.send("Look.");
  assert.match(h.lastToolResult().text, /repo_overview was refused: .* is outside this agent's folder/);
});

test("repo_overview's structure stops at 200 lines and says so", async (t) => {
  covers(t, "tool.repo_overview:limits");
  const files = Object.fromEntries(Array.from({ length: 210 }, (_, at) => [`many/f${String(at).padStart(3, "0")}.txt`, ""]));
  const h = await run(t, [call("repo_overview", { path: "many" })], { files });
  await h.send("Look.");
  const text = h.lastToolResult().text;
  assert.match(text, /\nf199\.txt\n\(Structure truncated\)$/);
  assert.doesNotMatch(text, /f200\.txt/);
});
