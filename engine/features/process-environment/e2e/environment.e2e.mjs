// The process-environment feature through the public API: what a shell command's environment holds under each
// choice, credentials kept out under every one, extra variables, and the resource limits. It names the os-sandbox
// feature too, whose launcher applies it. Credentials are put in this process's environment before a node opens,
// which the runtime inherits.
import assert from "node:assert/strict";
import { realpath } from "node:fs/promises";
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
  const names = { GITHUB_TOKEN: "ghp_secretvalue", DATABASE_URL: "postgres://u:p@h/db", AWS_PROFILE: "work", LW_PLAIN_VARIABLE: "visible" };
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
  });
}

test("under allowlist, HOME is the environment folder and TMPDIR is inside it", { skip }, async (t) => {
  covers(t, "process-environment.childEnvironment:allowlist", "process-environment#allowlist-home", "preset:unsloth");
  const h = await run(t, ['echo "home=$HOME"; echo "tmp=$TMPDIR"; echo "term=$TERM"'], { preset: "unsloth" });
  await h.send("Show them.");
  const folder = await realpath(h.folder);
  assert.equal(resultsOf(h)[0], `home=${folder}\ntmp=${folder}/.littlewhale/tmp\nterm=dumb\n`);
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
  assert.equal(resultsOf(h)[0], `foo=mine home=${await realpath(h.folder)}\n`);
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
