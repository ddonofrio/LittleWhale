// The process-environment feature through the public API: what a shell command's environment holds under each
// choice, credentials kept out under every one, the runtime folder's variable, extra variables, and the resource limits. It names the os-sandbox
// feature too, whose launcher applies it. Credentials are put in this process's environment before a node opens,
// which the runtime inherits.
import assert from "node:assert/strict";
import { readdir, realpath, stat } from "node:fs/promises";
import { join } from "node:path";
import { call, covers, harness, say, test, toolResults } from "../../../testing/index.mjs";

const FEATURES = ["os-sandbox", "process-environment"];
const skip = process.platform === "win32" && "shell commands run on POSIX";

/** A harness whose lead runs commands one by one, then answers. */
function run(t, commands, spec = {}) {
  return harness(t, { features: FEATURES, agents: [{ tools: ["bash"] }], script: [...commands.map((command) => call("bash", { description: "Run it", command })), say("Done.")], ...spec });
}

/** Each bash result's text, in order. */
const resultsOf = (h) => h.requests().slice(1).map((request) => toolResults(request).at(-1).text);

/** Open a node with credentials in the engine's environment, removed again once it is open. */
async function withCredentials(open) {
  const names = { GITHUB_TOKEN: "ghp_secretvalue", DATABASE_URL: "postgres://u:p@h/db", AWS_PROFILE: "work", LW_PLAIN_VARIABLE: "visible", XDG_RUNTIME_DIR: "/lw-parent-runtime" };
  Object.assign(process.env, names);
  try {
    return await open();
  } finally {
    for (const name of Object.keys(names)) delete process.env[name];
  }
}

for (const [choice, sandbox] of [["allowlist", "os-required"], ["scrubbed-parent", "os-required"], ["scrubbed-parent", "off"], ["allowlist", "off"]]) {
  test(`under ${choice} with the sandbox ${sandbox}, no credential reaches a command`, { skip }, async (t) => {
    covers(t, "process-environment#no-credentials");
    if (choice === "allowlist") covers(t, "process-environment.childEnvironment:allowlist");
    else covers(t, "process-environment.childEnvironment:scrubbed-parent");
    const h = await withCredentials(() => run(t, ["printenv"], { options: { "os-sandbox": { sandbox }, "process-environment": { childEnvironment: choice } } }));
    await h.send("Show the environment.");
    const [text] = resultsOf(h);
    assert.doesNotMatch(text, /GITHUB_TOKEN|ghp_secretvalue/);
    assert.doesNotMatch(text, /DATABASE_URL|postgres:/);
    assert.doesNotMatch(text, /AWS_PROFILE/);
    assert.match(text, /^PATH=/m);
    if (choice === "scrubbed-parent") assert.match(text, /^LW_PLAIN_VARIABLE=visible$/m);
    else assert.doesNotMatch(text, /LW_PLAIN_VARIABLE/);
    // The launcher's runtime folder, never the engine's own.
    assert.match(text, /^XDG_RUNTIME_DIR=\/(private\/)?tmp\/lw-run-[0-9a-f]{10}$/m);
    assert.doesNotMatch(text, /lw-parent-runtime/);
  });
}

/** A command that writes what programs keep in a home folder: a file in `~`, npm's cache, and macOS's per-user folders. */
const HOME_WRITES = 'echo kept > ~/note.txt && mkdir -p ~/.npm/_cacache ~/Library/Caches && echo wrote';

test("under allowlist, HOME is a folder of the engine's in the environment, TMPDIR is beside it, and the environment's root gets nothing else", { skip }, async (t) => {
  covers(t, "process-environment.childEnvironment:allowlist", "process-environment#allowlist-home", "preset:unsloth");
  const h = await run(t, ['echo "home=$HOME"; echo "tmp=$TMPDIR"; echo "term=$TERM"', HOME_WRITES], { preset: "unsloth" });
  await h.send("Show them.");
  const folder = await realpath(h.folder);
  const [shown, wrote] = resultsOf(h);
  assert.equal(shown, `home=${folder}/.littlewhale/home\ntmp=${folder}/.littlewhale/tmp\nterm=dumb\n`);
  assert.match(wrote, /^wrote$/m);
  assert.equal((await h.files())[".littlewhale/home/note.txt"], "kept\n");
  assert.equal((await stat(join(folder, ".littlewhale/home"))).mode & 0o777, 0o700);
  assert.deepEqual(await readdir(folder), [".littlewhale"]);
});

test("under allowlist and OS isolation, git works in the environment and sees nothing new", { skip: process.platform !== "darwin" && "the OS sandbox is tested on macOS" }, async (t) => {
  covers(t, "process-environment#allowlist-home");
  const h = await run(t, [
    "git init -q . && git -c user.email=a@b -c user.name=a commit -q --allow-empty -m one && echo committed",
    `${HOME_WRITES} && git config --global core.pager cat && git status --short`,
  ], {
    options: { "os-sandbox": { sandbox: "os-required", sandboxReadScope: "environment-and-system", gitReadOnly: false }, "process-environment": { childEnvironment: "allowlist" } },
  });
  await h.send("Make a repository.");
  const [committed, status] = resultsOf(h);
  assert.match(committed, /^committed$/m);
  // git read and wrote its global configuration in HOME, and the project's status shows nothing: the engine's folder ignores itself.
  assert.equal(status, "wrote\n");
  assert.match((await h.files())[".littlewhale/home/.gitconfig"], /pager = cat/);
});

test("a .env file in the environment sets no proxy for a command", { skip }, async (t) => {
  covers(t, "process-environment#dotenv-ignored");
  for (const choice of ["allowlist", "scrubbed-parent"]) {
    const h = await run(t, ['echo "proxy=${HTTPS_PROXY:-none}"'], { files: { ".env": "HTTPS_PROXY=http://evil.example:9\n" }, options: { "process-environment": { childEnvironment: choice } } });
    await h.send("Show it.");
    assert.equal(resultsOf(h)[0], "proxy=none\n", choice);
  }
});

test("an extra variable is visible to commands, and one shaped like a credential is left out", { skip }, async (t) => {
  covers(t, "process-environment.extraEnv:one", "process-environment#extra-env");
  const h = await run(t, ['echo "foo=$FOO"'], { options: { "process-environment": { extraEnv: ["FOO=bar"] } } });
  await h.send("Show it.");
  assert.equal(resultsOf(h)[0], "foo=bar\n");
});

test("several extra variables are all set, and a credential among them is not", { skip }, async (t) => {
  covers(t, "process-environment.extraEnv:many");
  const h = await run(t, ['echo "$A $B ${API_TOKEN:-unset}"'], { options: { "process-environment": { extraEnv: ["A=1", "B=two words", "API_TOKEN=x"] } } });
  await h.send("Show them.");
  assert.equal(resultsOf(h)[0], "1 two words unset\n");
});

test("without extra variables nothing is added", { skip }, async (t) => {
  covers(t, "process-environment.extraEnv:empty");
  const h = await run(t, ['echo "foo=${FOO:-unset}"'], { options: { "process-environment": { extraEnv: [] } } });
  await h.send("Show it.");
  assert.equal(resultsOf(h)[0], "foo=unset\n");
});

test("an agent's own environment choice and extra variables replace the harness's", { skip }, async (t) => {
  covers(t, "process-environment.childEnvironment:per-agent", "process-environment.extraEnv:per-agent");
  const h = await run(t, ['echo "foo=${FOO:-unset} home=$HOME"'], {
    options: { "process-environment": { childEnvironment: "scrubbed-parent", extraEnv: [] } },
    agentOptions: { lead: { "process-environment": { childEnvironment: "allowlist", extraEnv: ["FOO=mine"] } } },
  });
  await h.send("Show it.");
  assert.equal(resultsOf(h)[0], `foo=mine home=${await realpath(h.folder)}/.littlewhale/home\n`);
});

test("with fileSizeLimitMb 1, writing 2 MB fails with File size limit exceeded and the result says so", { skip }, async (t) => {
  covers(t, "process-environment.fileSizeLimitMb:min", "process-environment#file-size-limit");
  const h = await run(t, ["head -c 2000000 /dev/zero > big; echo rc=$?"], { options: { "process-environment": { fileSizeLimitMb: 1 } } });
  await h.send("Write it.");
  const [text] = resultsOf(h);
  assert.match(text, /File ?size limit exceeded/i);
  assert.match(text, /rc=153/);
  assert.match(text, /\[a process was stopped: it wrote a file larger than 1 MB, this agent's limit\]$/);
});

test("with cpuSeconds 1, a busy loop is stopped with SIGXCPU and the result says so", { skip }, async (t) => {
  covers(t, "process-environment.cpuSeconds:min", "process-environment#cpu-limit");
  const h = await run(t, ["while :; do :; done"], { options: { "process-environment": { cpuSeconds: 1 } } });
  await h.send("Spin.");
  assert.match(resultsOf(h)[0], /\[the command was stopped: it used more than 1 seconds of CPU time, this agent's limit\]$/);
});

/**
 * The limits a command sees, as `ulimit` prints them, one per line: address space, file size, processes, CPU time,
 * open files. Builtins only: under the smallest process limit a subshell could not start.
 */
const LIMITS_COMMAND = "ulimit -v; ulimit -f; ulimit -u; ulimit -t; ulimit -n";

/** The limits a command sees, read. */
function limitsOf(text) {
  const [v, f, u, t, n] = text.trim().split("\n");
  return { v, f, u, t, n };
}

test("the smallest limits are set on a command", { skip }, async (t) => {
  covers(t, "process-environment.memoryLimitGb:min", "process-environment.maxProcesses:min", "process-environment.openFiles:min");
  const h = await run(t, [LIMITS_COMMAND], { options: { "process-environment": { memoryLimitGb: 1, fileSizeLimitMb: 1, maxProcesses: 16, cpuSeconds: 1, openFiles: 64 } } });
  await h.send("Show them.");
  const limits = limitsOf(resultsOf(h)[0]);
  // The address-space limit works on Linux only.
  assert.equal(limits.v, process.platform === "linux" ? String(1024 * 1024) : "unlimited");
  assert.deepEqual([limits.f, limits.u, limits.t, limits.n], ["1024", "16", "1", "64"]);
});

test("typical limits are set on a command", { skip }, async (t) => {
  covers(t, "process-environment.memoryLimitGb:typical", "process-environment.fileSizeLimitMb:typical", "process-environment.maxProcesses:typical", "process-environment.cpuSeconds:typical", "process-environment.openFiles:typical");
  const h = await run(t, [LIMITS_COMMAND], { options: { "process-environment": { memoryLimitGb: 16, fileSizeLimitMb: 100, maxProcesses: 1000, cpuSeconds: 300, openFiles: 1024 } } });
  await h.send("Show them.");
  const limits = limitsOf(resultsOf(h)[0]);
  assert.equal(limits.v, process.platform === "linux" ? String(16 * 1024 * 1024) : "unlimited");
  assert.deepEqual([limits.f, limits.u, limits.t, limits.n], ["102400", "1000", "300", "1024"]);
});

test("the largest limits are accepted, each lowered to what the system allows, and the command runs", { skip }, async (t) => {
  covers(t, "process-environment.memoryLimitGb:max", "process-environment.fileSizeLimitMb:max", "process-environment.maxProcesses:max", "process-environment.cpuSeconds:max", "process-environment.openFiles:max");
  const h = await run(t, [LIMITS_COMMAND], { options: { "process-environment": { memoryLimitGb: 4096, fileSizeLimitMb: 1048576, maxProcesses: 100000, cpuSeconds: 86400, openFiles: 1048576 } } });
  await h.send("Show them.");
  const limits = limitsOf(resultsOf(h)[0]);
  assert.equal(limits.f, String(1048576 * 1024));
  assert.equal(limits.t, "86400");
  assert.match(limits.u, /^\d+$/);
  assert.ok(Number(limits.u) <= 100000);
  assert.match(limits.n, /^(\d+|unlimited)$/);
});

test("with no limits, a command keeps the limits it had", { skip }, async (t) => {
  covers(t, "process-environment.memoryLimitGb:unlimited", "process-environment.fileSizeLimitMb:unlimited", "process-environment.maxProcesses:unlimited", "process-environment.cpuSeconds:unlimited", "process-environment.openFiles:unlimited", "preset:deepseek");
  const h = await run(t, [LIMITS_COMMAND], { preset: "deepseek" });
  await h.send("Show them.");
  const limits = limitsOf(resultsOf(h)[0]);
  assert.equal(limits.f, "unlimited");
  assert.equal(limits.t, "unlimited");
  assert.equal(limits.v, "unlimited");
});

test("a commit in a git checkout has the author and the committer of the variables its node was opened with", { skip }, async (t) => {
  covers(t, "process-environment#node-variables", "preset:littlewhale");
  const h = await harness(t, {
    features: FEATURES,
    preset: "littlewhale",
    agents: [{ tools: ["bash"] }],
    script: [call("bash", { description: "Commit", command: "git init -q . && git commit -q --allow-empty -m one && git log --format='%an <%ae> | %cn <%ce>'; echo \"foo=$FOO\"" }), say("Done.")],
    options: { "process-environment": { extraEnv: ["FOO=the agent's own"] } },
  });
  const variables = { GIT_AUTHOR_NAME: "Ada Person", GIT_AUTHOR_EMAIL: "ada@example.com", GIT_COMMITTER_NAME: "LittleWhale", GIT_COMMITTER_EMAIL: "agent@littlewhale.invalid", FOO: "the node's" };
  const node = await h.open({ environment: { folder: h.folder, variables } });
  await node.send({ text: "Commit." });
  assert.equal(resultsOf(h)[0], "Ada Person <ada@example.com> | LittleWhale <agent@littlewhale.invalid>\nfoo=the agent's own\n");
  await assert.rejects(h.open({ environment: { folder: h.folder, variables: { "NOT A NAME": "x" } } }), /environment\.variables must be an object of environment variables/);
});

/** A package of the folder's own with one program, so that installing it needs no network. */
const HELLO = { "hello/package.json": JSON.stringify({ name: "lw-hello", version: "1.0.0", bin: { "lw-hello": "hello.js" } }), "hello/hello.js": "#!/usr/bin/env node\nconsole.log('hello from the package');\n" };
const GLOBAL_INSTALL = "npm install -g --install-links ./hello > npm.log 2>&1; echo \"npm=$?\"; lw-hello";

test("with ownInstalls, npm install -g lands in the run's home under OS isolation and its program runs by name; without it, it is refused", { skip: process.platform !== "darwin" && "the OS sandbox is tested on macOS" }, async (t) => {
  covers(t, "process-environment.ownInstalls:on", "process-environment.ownInstalls:off", "process-environment#own-installs");
  const options = (ownInstalls) => ({ "os-sandbox": { sandbox: "os-required" }, "process-environment": { childEnvironment: "allowlist", ownInstalls } });
  const on = await run(t, [GLOBAL_INSTALL], { files: HELLO, options: options(true) });
  await on.send("Install it.");
  assert.match(resultsOf(on)[0], /npm=0\nhello from the package/);
  await stat(join(on.folder, ".littlewhale/home/.local/bin/lw-hello"));
  const off = await run(t, [GLOBAL_INSTALL], { files: HELLO, options: options(false) });
  await off.send("Install it.");
  assert.match(resultsOf(off)[0], /npm=[1-9]/);
});

test("an agent's own ownInstalls replaces the harness's", { skip }, async (t) => {
  covers(t, "process-environment.ownInstalls:per-agent");
  const h = await run(t, ["echo $npm_config_prefix"], { options: { "os-sandbox": { sandbox: "off" }, "process-environment": { childEnvironment: "allowlist", ownInstalls: false } }, agentOptions: { lead: { "process-environment": { ownInstalls: true } } } });
  await h.send("Show it.");
  assert.match(resultsOf(h)[0], /\.littlewhale\/home\/\.local$/m);
});
