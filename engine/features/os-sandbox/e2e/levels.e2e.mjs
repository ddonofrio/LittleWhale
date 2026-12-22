// The os-sandbox feature through the public API, on macOS: each level, what a confined command may read and write,
// .git, escalation, the environment scan, and the launch record. A host without a backend is simulated with
// LITTLEWHALE_SANDBOX_BACKEND=none, which the runtime inherits from this process.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { chmod, link, mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { call, covers, harness, say, test, toolResults } from "../../../testing/index.mjs";
import { DENIED_FOR_GOOD } from "../rule.mjs";

const FEATURES = ["os-sandbox"];

// The commands here have the home of whoever runs the tests, whose git configuration the sandbox does not let them read.
process.env.GIT_CONFIG_GLOBAL = "/dev/null";

const skip = process.platform !== "darwin" && "the OS sandbox is tested on macOS";

/** One bash call's spec. */
const bash = (command, extra = {}) => call("bash", { description: "Run it", command, ...extra });

/** A harness whose lead runs commands one by one, then answers. */
function run(t, commands, spec = {}) {
  return harness(t, { features: FEATURES, agents: [{ tools: ["bash"] }], script: [...commands.map((command) => bash(command)), say("Done.")], ...spec });
}

/** Each bash result's text, in order. */
function resultsOf(h) {
  return h.requests().slice(1).map((request) => toolResults(request).at(-1));
}

/** The launch records in the lead's log. */
const records = (h) => h.sessionEvents().filter((event) => event.type === "plugin:littlewhale/os-sandbox").map((event) => event.data);

/** Run with the backend hidden from the runtime. */
async function withoutBackend(t, open) {
  process.env.LITTLEWHALE_SANDBOX_BACKEND = "none";
  try {
    return await open();
  } finally {
    delete process.env.LITTLEWHALE_SANDBOX_BACKEND;
  }
}

/** A folder outside the environment and the system folders, holding `secret.txt`. */
async function outsideFolder(t) {
  const folder = await realpath(await mkdtemp(join(tmpdir(), "lw-sandbox-away-")));
  t.after(() => rm(folder, { recursive: true, force: true }));
  await writeFile(join(folder, "secret.txt"), "far away");
  return folder;
}

test("under os-required with a backend, writes land only inside the environment and TMPDIR is inside it", { skip }, async (t) => {
  covers(t, "os-sandbox.sandbox:os-required", "os-sandbox#writes-inside-only", "preset:littlewhale");
  const away = await outsideFolder(t);
  const h = await run(t, [`touch ${away}/x; touch /tmp/lw-sandbox-probe-$$; touch inside.txt && echo made; echo "tmp=$TMPDIR"; touch "$TMPDIR/t" && echo tmp-ok`], { preset: "littlewhale" });
  await h.send("Try writing.");
  const [result] = resultsOf(h);
  const folder = await realpath(h.folder);
  assert.match(result.text, /x: Operation not permitted/);
  assert.match(result.text, /lw-sandbox-probe-\d+: Operation not permitted/);
  assert.match(result.text, /made/);
  assert.match(result.text, new RegExp(`tmp=${folder}/\\.littlewhale/tmp`));
  assert.match(result.text, /tmp-ok/);
  assert.equal(existsSync(join(away, "x")), false);
});

/** A Python program that serves a Unix socket in XDG_RUNTIME_DIR, connects to it, and prints what came through. */
const SOCKET_PROBE = [
  "import os, socket",
  "path = os.path.join(os.environ['XDG_RUNTIME_DIR'], 'probe.sock')",
  "server = socket.socket(socket.AF_UNIX); server.bind(path); server.listen(1)",
  "client = socket.socket(socket.AF_UNIX); client.connect(path); client.sendall(b'through')",
  "peer, _ = server.accept(); print('socket=' + peer.recv(16).decode())",
  "os.unlink(path)",
].join("\n");

for (const scope of ["environment-and-system", "all"]) {
  test(`under os-required with ${scope} reads, a command can serve and reach a Unix socket in its short runtime folder, and /tmp stays unwritable`, { skip }, async (t) => {
    covers(t, "os-sandbox.sandbox:os-required", "os-sandbox#runtime-folder", `os-sandbox.sandboxReadScope:${scope}`);
    const h = await run(t, [`echo "runtime=$XDG_RUNTIME_DIR"; ls -ld "$XDG_RUNTIME_DIR"; /usr/bin/python3 -c "${SOCKET_PROBE}"; touch /tmp/lw-sandbox-probe-$$`], { options: { "os-sandbox": { sandboxReadScope: scope } } });
    await h.send("Use a socket.");
    const [{ text }] = resultsOf(h);
    const runtime = /^runtime=(\S+)$/m.exec(text)?.[1];
    assert.match(runtime ?? "", /^\/private\/tmp\/lw-run-[0-9a-f]{10}$/, text);
    assert.ok(runtime.length + "/lw-0123456789ab.sock".length < 100);
    assert.equal(runtime.startsWith(await realpath(h.folder)), false);
    assert.match(text, /^drwx------[@+ ]/m);
    assert.match(text, /^socket=through$/m);
    assert.match(text, /lw-sandbox-probe-\d+: Operation not permitted/);
  });
}

test("under os-required without a backend, the call returns SANDBOX_UNAVAILABLE and nothing runs", { skip }, async (t) => {
  covers(t, "os-sandbox#required-unavailable");
  const h = await withoutBackend(t, () => run(t, ["touch ran.txt"], { options: { "os-sandbox": { sandbox: "os-required" } } }));
  await h.send("Run it.");
  const result = h.lastToolResult();
  assert.equal(result.error, true);
  assert.match(result.text, /no sandbox backend is usable on this host/);
  assert.equal(existsSync(join(h.folder, "ran.txt")), false);
});

test("under os-preferred without a backend, the command runs with the fallback note and the record says software", { skip }, async (t) => {
  covers(t, "os-sandbox.sandbox:os-preferred", "os-sandbox#preferred-fallback", "os-sandbox#launch-record");
  const h = await withoutBackend(t, () => run(t, ["touch ran.txt && echo ran"], { options: { "os-sandbox": { sandbox: "os-preferred" } } }));
  await h.send("Run it.");
  const [result] = resultsOf(h);
  assert.match(result.text, /ran/);
  assert.match(result.text, /OS isolation is unavailable on this host\. Commands still run, with software safeguards only and no OS isolation\.$/);
  const [record] = records(h);
  assert.deepEqual({ ...record, call: undefined }, { kind: "launch", call: undefined, tool: "bash", requested: "os-preferred", effective: "software", backend: "software-safeguards", limitations: ["no_filesystem_isolation", "no_process_isolation", "network_by_environment_only"] });
});

test("under os-preferred with a backend, the command is confined and the record names Seatbelt", { skip }, async (t) => {
  covers(t, "os-sandbox.sandbox:os-preferred", "os-sandbox#launch-record");
  const h = await run(t, ["touch /tmp/lw-sandbox-probe-$$ || echo refused"], { options: { "os-sandbox": { sandbox: "os-preferred" } } });
  await h.send("Run it.");
  assert.match(resultsOf(h)[0].text, /refused/);
  const [record] = records(h);
  assert.equal(record.effective, "os");
  assert.equal(record.backend, "macos-seatbelt");
});

test("under software, commands are not confined by the OS", { skip }, async (t) => {
  covers(t, "os-sandbox.sandbox:software");
  const away = await outsideFolder(t);
  const h = await run(t, [`cat ${away}/secret.txt`], { options: { "os-sandbox": { sandbox: "software" } } });
  await h.send("Read it.");
  assert.match(resultsOf(h)[0].text, /far away/);
});

test("under off, commands run as plain processes and may write outside", { skip }, async (t) => {
  covers(t, "os-sandbox.sandbox:off", "preset:kilo");
  const away = await outsideFolder(t);
  const h = await run(t, [`touch ${away}/written && echo wrote`], { preset: "kilo", options: { "os-sandbox": { gitReadOnly: false } } });
  await h.send("Write it.");
  assert.match(resultsOf(h)[0].text, /wrote/);
  assert.equal(existsSync(join(away, "written")), true);
});

test("under environment-and-system, a file outside the environment cannot be read and the system folders can", { skip }, async (t) => {
  covers(t, "os-sandbox.sandbox:os-required", "os-sandbox.sandboxReadScope:environment-and-system", "os-sandbox#read-scope");
  const away = await outsideFolder(t);
  const h = await run(t, [`cat ${away}/secret.txt; ls /usr/bin | grep -c . ; cat local.txt`], { files: { "local.txt": "here" }, options: { "os-sandbox": { sandboxReadScope: "environment-and-system" } } });
  await h.send("Read them.");
  const { text } = resultsOf(h)[0];
  assert.match(text, /secret\.txt: Operation not permitted/);
  assert.doesNotMatch(text, /far away/);
  assert.match(text, /^\d+$/m);
  assert.match(text, /here/);
});

/**
 * A home with a tool as version managers install one: `.local/bin/greet` on the PATH links into a versioned folder,
 * whose program reads a file of its own beside it. The home also holds a secret, and a key with a program's mode in
 * a folder that is on the PATH by mistake.
 */
async function homeWithTool(t) {
  const home = await realpath(await mkdtemp(join(tmpdir(), "lw-sandbox-home-")));
  t.after(() => rm(home, { recursive: true, force: true }));
  const release = join(home, ".local/share/greet-1.2.0");
  for (const folder of [join(release, "bin"), join(release, "lib"), join(home, ".local/bin"), join(home, ".ssh"), join(home, ".cache/greet")]) await mkdir(folder, { recursive: true });
  await writeFile(join(release, "lib/words.txt"), "hello from the tool\n");
  await writeFile(join(release, "bin/greet"), `#!/bin/bash\ncat "${release}/lib/words.txt"\n`);
  await chmod(join(release, "bin/greet"), 0o755);
  await symlink("../share/greet-1.2.0/bin/greet", join(home, ".local/bin/greet"));
  await writeFile(join(home, "secret.txt"), "far away");
  await writeFile(join(home, ".ssh/id_test"), "far away");
  await chmod(join(home, ".ssh/id_test"), 0o755);
  await writeFile(join(home, ".cache/greet/data.txt"), "cached words\n");
  return home;
}

/** Open a harness whose engine runs with a user's home, and with that home's tools first on the PATH. */
async function atHome(t, home, open) {
  const { HOME, PATH } = process.env;
  t.after(() => Object.assign(process.env, { HOME, PATH }));
  Object.assign(process.env, { HOME: home, PATH: `${home}/.local/bin:${home}/.ssh:${PATH}` });
  return open();
}

test("under environment-and-system, a command runs a tool installed in the user's home and cannot read the rest of that home", { skip }, async (t) => {
  covers(t, "os-sandbox#user-tools", "os-sandbox.sandboxReadFolders:empty", "preset:littlewhale");
  const home = await homeWithTool(t);
  const h = await atHome(t, home, () => run(t, [`greet; cat ${home}/secret.txt ${home}/.ssh/id_test; ls ${home}; touch ${home}/.local/share/greet-1.2.0/x`], { preset: "littlewhale" }));
  await h.send("Greet.");
  const { text } = resultsOf(h)[0];
  assert.match(text, /hello from the tool/);
  assert.match(text, /secret\.txt: Operation not permitted/);
  assert.match(text, /id_test: Operation not permitted/);
  assert.match(text, /ls: .*: Operation not permitted/);
  assert.match(text, /greet-1\.2\.0\/x: Operation not permitted/);
  assert.doesNotMatch(text, /far away/);
});

test("under environment-and-system, a folder of the user's list can be read, and its neighbours cannot", { skip }, async (t) => {
  covers(t, "os-sandbox.sandboxReadFolders:one");
  const home = await homeWithTool(t);
  const h = await atHome(t, home, () => run(t, [`cat ${home}/.cache/greet/data.txt; cat ${home}/secret.txt`], { options: { "os-sandbox": { sandboxReadScope: "environment-and-system", sandboxReadFolders: ["~/.cache/greet"] } } }));
  await h.send("Read.");
  const { text } = resultsOf(h)[0];
  assert.match(text, /cached words/);
  assert.match(text, /secret\.txt: Operation not permitted/);
  assert.deepEqual(notices(h), []);
});

test("several listed folders are opened, and the user is told once of one that is not there", { skip }, async (t) => {
  covers(t, "os-sandbox.sandboxReadFolders:many");
  const home = await homeWithTool(t);
  const h = await atHome(t, home, () => run(t, [`cat ${home}/.cache/greet/data.txt`, `cat ${home}/.ssh/id_test`], { options: { "os-sandbox": { sandboxReadScope: "environment-and-system", sandboxReadFolders: ["~/.cache/greet", `${home}/.ssh`, "~/gone"] } } }));
  await h.send("Read.");
  assert.deepEqual(resultsOf(h).map((result) => result.text.trim()), ["cached words", "far away"]);
  assert.deepEqual(notices(h), ["More folders commands may read names ~/gone, which is not on this machine or not an absolute path: nothing is opened for it."]);
});

test("under the all read scope, a file outside the environment can be read", { skip }, async (t) => {
  covers(t, "os-sandbox.sandboxReadScope:all", "preset:deepseek");
  const away = await outsideFolder(t);
  const h = await run(t, [`cat ${away}/secret.txt`], { preset: "deepseek" });
  await h.send("Read it.");
  assert.match(resultsOf(h)[0].text, /far away/);
});

/** Make the environment a git repository with one commit, from this process, outside any sandbox. */
function makeRepository(folder) {
  const git = (...args) => execFileSync("git", ["-c", "user.email=a@b", "-c", "user.name=a", ...args], { cwd: folder, stdio: "ignore" });
  git("init", "-q", ".");
  git("commit", "-q", "--allow-empty", "-m", "one");
}

const GIT_COMMIT = "git -c user.email=a@b -c user.name=a commit -q --allow-empty -m two && echo committed";

/** The number of commits in the environment's repository. */
const commits = (folder) => Number(execFileSync("git", ["rev-list", "--count", "HEAD"], { cwd: folder }).toString().trim());

test("with gitReadOnly and escalation off, a git commit fails with a permission error", { skip }, async (t) => {
  covers(t, "os-sandbox.gitReadOnly:on", "os-sandbox.escalation:off", "os-sandbox#git-read-only");
  const h = await run(t, [GIT_COMMIT], { options: { "os-sandbox": { gitReadOnly: true, escalation: "off" } } });
  makeRepository(h.folder);
  await h.send("Commit.");
  const { text } = resultsOf(h)[0];
  assert.match(text, /\.git\/[^\n]*Operation not permitted/);
  assert.doesNotMatch(text, /committed/);
  assert.equal(commits(h.folder), 1);
});

test("with gitReadOnly and escalation ask, a git commit asks first and runs when approved", { skip }, async (t) => {
  covers(t, "os-sandbox.gitReadOnly:on", "os-sandbox.escalation:ask", "os-sandbox#git-read-only");
  const h = await run(t, [GIT_COMMIT, "git status --short && echo looked"], {
    options: { "os-sandbox": { gitReadOnly: true, escalation: "ask" } },
    client: { approvals: true },
    answer: (request) => (request.kind === "approval" ? { choice: "once" } : undefined),
  });
  makeRepository(h.folder);
  await h.send("Commit.");
  const [interaction] = h.eventsOf("interaction");
  assert.equal(interaction.tool, "bash");
  assert.match(interaction.reason, /bash wants to change the git repository \(\.git is read-only in the sandbox\): git -c/);
  assert.match(resultsOf(h)[0].text, /committed/);
  assert.equal(commits(h.folder), 2);
  // A command that does not change the repository runs without asking.
  assert.equal(h.eventsOf("interaction").length, 1);
  assert.match(resultsOf(h)[1].text, /looked/);
});

test("without gitReadOnly, a git commit runs", { skip }, async (t) => {
  covers(t, "os-sandbox.gitReadOnly:off");
  const h = await run(t, [GIT_COMMIT], { options: { "os-sandbox": { gitReadOnly: false } } });
  makeRepository(h.folder);
  await h.send("Commit.");
  assert.match(resultsOf(h)[0].text, /committed/);
  assert.equal(commits(h.folder), 2);
});

/** The parameters bash offers in a request. */
const bashParameters = (request) => Object.keys(request.body.tools.find((tool) => tool.function.name === "bash").function.parameters.properties);

test("with escalation off, bash offers no sandbox_permissions and a call that uses them is refused", { skip }, async (t) => {
  covers(t, "os-sandbox.escalation:off", "os-sandbox#escalation-off");
  const away = await outsideFolder(t);
  const h = await harness(t, {
    features: FEATURES,
    agents: [{ tools: ["bash"] }],
    options: { "os-sandbox": { escalation: "off" } },
    script: [bash(`touch ${away}/x`, { sandbox_permissions: "danger-full-access", justification: "It belongs there." }), say("Refused.")],
  });
  await h.send("Write outside.");
  assert.ok(!bashParameters(h.requests()[0]).includes("sandbox_permissions"));
  assert.ok(!bashParameters(h.requests()[0]).includes("justification"));
  assert.equal(h.lastToolResult().text, "Error: sandbox_permissions and justification are not available: this agent's commands always run under the same sandbox. Run the command without them, inside the environment folder.");
  assert.equal(existsSync(join(away, "x")), false);
});

test("with escalation ask, bash offers sandbox_permissions and an approved escalation runs outside the sandbox", { skip }, async (t) => {
  covers(t, "os-sandbox.escalation:ask");
  const away = await outsideFolder(t);
  const h = await harness(t, {
    features: FEATURES,
    agents: [{ tools: ["bash"] }],
    options: { "os-sandbox": { escalation: "ask" } },
    client: { approvals: true },
    answer: (request) => (request.kind === "approval" ? { choice: "once" } : undefined),
    script: [bash(`touch ${away}/x && echo wrote`, { sandbox_permissions: "danger-full-access", justification: "It belongs there." }), say("Done.")],
  });
  await h.send("Write outside.");
  assert.ok(bashParameters(h.requests()[0]).includes("sandbox_permissions"));
  assert.equal(h.eventsOf("interaction").length, 1);
  assert.equal(existsSync(join(away, "x")), true);
});

/** DeepSeek Harness's words when a file access is denied, and its offer of wider access. */
const DENIED = "[sandbox: file access denied under workspace-write mode]";
const OFFER = /escalation available|sandbox_permissions/;

test("with escalation off, a command the sandbox refuses is told that it stays refused, and is offered nothing", { skip }, async (t) => {
  covers(t, "os-sandbox.escalation:off", "os-sandbox#refusal-stays");
  const away = await outsideFolder(t);
  const h = await run(t, [`touch ${away}/x`], { options: { "os-sandbox": { escalation: "off" } } });
  await h.send("Write outside.");
  const [{ text }] = resultsOf(h);
  assert.ok(text.endsWith(`x: Operation not permitted\n${DENIED}\n${DENIED_FOR_GOOD.command}\n[exit code: 1]`), text);
  assert.doesNotMatch(JSON.stringify(h.requests().at(-1).body), OFFER);
  assert.doesNotMatch(JSON.stringify(h.sessionEvents()), /escalation available/, "the log holds what the model read");
});

test("with escalation off, a background command the sandbox refuses is told so when it is read and when it ends", { skip }, async (t) => {
  covers(t, "os-sandbox#refusal-stays");
  const away = await outsideFolder(t);
  const start = (command) => call("bash", { description: "Start", command, run_in_background: true });
  const jobOf = (request) => /started background job (\S+)/.exec(toolResults(request).at(-1).text)[1];
  const h = await harness(t, {
    features: FEATURES,
    agents: [{ tools: ["bash", "job_output"] }],
    options: { "os-sandbox": { escalation: "off" } },
    script: [start(`touch ${away}/x`), (request) => call("job_output", { job_id: jobOf(request), wait: true }), start(`sleep 0.5; touch ${away}/y`), bash("sleep 2"), say("Done.")],
  });
  await h.send("Write outside.");
  const sent = JSON.stringify(h.requests().at(-1).body);
  assert.match(toolResults(h.requests()[2]).at(-1).text, new RegExp(DENIED_FOR_GOOD.command.replace(/[[\]$]/g, "\\$&")));
  assert.match(sent, /background job [^"]*exit code: 1; [^"]*it stays refused/, "the notice of the second job's end");
  assert.doesNotMatch(sent, OFFER);
});

test("with escalation ask, a command the sandbox refuses is offered to ask the user", { skip }, async (t) => {
  covers(t, "os-sandbox.escalation:ask", "os-sandbox#refusal-stays");
  const away = await outsideFolder(t);
  const h = await run(t, [`touch ${away}/x`], { options: { "os-sandbox": { escalation: "ask" } } });
  await h.send("Write outside.");
  assert.match(resultsOf(h)[0].text, /\[sandbox: escalation available — retry this exact command once with sandbox_permissions .*; the approval prompt asks the user\]/);
});

test("an agent's own escalation value replaces the harness's", { skip }, async (t) => {
  covers(t, "os-sandbox.escalation:per-agent");
  const h = await harness(t, { features: FEATURES, agents: [{ tools: ["bash"] }], options: { "os-sandbox": { escalation: "ask" } }, agentOptions: { lead: { "os-sandbox": { escalation: "off" } } }, script: [say("Hello.")] });
  await h.send("Hello.");
  assert.ok(!bashParameters(h.requests()[0]).includes("sandbox_permissions"));
});

test("an agent's own sandbox level replaces the harness's", { skip }, async (t) => {
  covers(t, "os-sandbox.sandbox:per-agent");
  const away = await outsideFolder(t);
  const h = await run(t, [`touch ${away}/x && echo wrote`], { options: { "os-sandbox": { sandbox: "os-required" } }, agentOptions: { lead: { "os-sandbox": { sandbox: "off" } } } });
  await h.send("Write.");
  assert.match(resultsOf(h)[0].text, /wrote/);
});

test("an agent's own read scope replaces the harness's", { skip }, async (t) => {
  covers(t, "os-sandbox.sandboxReadScope:per-agent");
  const away = await outsideFolder(t);
  const h = await run(t, [`cat ${away}/secret.txt`], { options: { "os-sandbox": { sandboxReadScope: "environment-and-system" } }, agentOptions: { lead: { "os-sandbox": { sandboxReadScope: "all" } } } });
  await h.send("Read.");
  assert.match(resultsOf(h)[0].text, /far away/);
});

test("an agent's own gitReadOnly replaces the harness's", { skip }, async (t) => {
  covers(t, "os-sandbox.gitReadOnly:per-agent");
  const h = await run(t, [GIT_COMMIT], { options: { "os-sandbox": { gitReadOnly: true, escalation: "off" } }, agentOptions: { lead: { "os-sandbox": { gitReadOnly: false } } } });
  makeRepository(h.folder);
  await h.send("Commit.");
  assert.match(resultsOf(h)[0].text, /committed/);
});

test("an environment holding a Unix socket refuses shell calls with a sentence naming it", { skip }, async (t) => {
  covers(t, "os-sandbox#host-channel");
  const h = await run(t, ["echo ran"]);
  const path = join(await realpath(h.folder), "s.sock");
  const server = createServer();
  await new Promise((done) => server.listen(path, done));
  t.after(() => new Promise((done) => server.close(done)));
  await h.send("Run.");
  assert.equal(h.lastToolResult().text, `Error: this command was not run: the environment folder contains a device or IPC node: ${path}. A socket, pipe, device, or mount in the folder would let a command reach past the sandbox. Remove it, then run the command again.`);
});

/** Lay the environment out as pnpm lays out node_modules: files hard-linked from a store outside it. */
async function pnpmLayout(t, folder) {
  const store = await realpath(await mkdtemp(join(tmpdir(), "lw-pnpm-store-")));
  t.after(() => rm(store, { recursive: true, force: true }));
  const files = ["index.js", "package.json", "lib/util.js"];
  for (const file of files) {
    const stored = join(store, file);
    await mkdir(join(stored, ".."), { recursive: true });
    await writeFile(stored, `// ${file}\n`);
    const linked = join(folder, "node_modules/.pnpm/left-pad@1.3.0/node_modules/left-pad", file);
    await mkdir(join(linked, ".."), { recursive: true });
    await link(stored, linked);
  }
  return files.length;
}

/** The os-sandbox feature's notices. */
const notices = (h) => h.eventsOf("notice").filter((event) => event.feature === "os-sandbox").map((event) => event.text);

test("an environment laid out as pnpm lays out node_modules runs shell commands under littlewhale, and the user is told once", { skip }, async (t) => {
  covers(t, "os-sandbox.outsideHardLinks:notice", "os-sandbox#outside-hard-links", "preset:littlewhale");
  const h = await run(t, ["ls node_modules/.pnpm && echo first", "echo second"], { preset: "littlewhale" });
  const count = await pnpmLayout(t, await realpath(h.folder));
  await h.send("Look.");
  assert.deepEqual(resultsOf(h).map((result) => result.text), ["left-pad@1.3.0\nfirst\n", "second\n"]);
  const told = notices(h);
  assert.equal(told.length, 1);
  assert.match(told[0], new RegExp(`^The environment holds ${count} files hard-linked from outside it \\(such as .*node_modules/\\.pnpm/left-pad@1\\.3\\.0/node_modules/left-pad/.*\\)`));
});

test("with outsideHardLinks refuse, shell calls are refused while files are linked from outside", { skip }, async (t) => {
  covers(t, "os-sandbox.outsideHardLinks:refuse", "preset:unsloth");
  const h = await run(t, ["echo ran"], { preset: "unsloth" });
  await pnpmLayout(t, await realpath(h.folder));
  await h.send("Run.");
  assert.match(h.lastToolResult().text, /^Error: this command was not run: the environment folder contains 3 files hard-linked from outside it, such as /);
});

test("with outsideHardLinks ignore, shell calls run and nothing is told", { skip }, async (t) => {
  covers(t, "os-sandbox.outsideHardLinks:ignore");
  const h = await run(t, ["echo ran"], { options: { "os-sandbox": { outsideHardLinks: "ignore" } } });
  await pnpmLayout(t, await realpath(h.folder));
  await h.send("Run.");
  assert.equal(resultsOf(h)[0].text, "ran\n");
  assert.deepEqual(notices(h), []);
});

test("an agent's own outsideHardLinks replaces the harness's", { skip }, async (t) => {
  covers(t, "os-sandbox.outsideHardLinks:per-agent");
  const h = await run(t, ["echo ran"], { options: { "os-sandbox": { outsideHardLinks: "refuse" } }, agentOptions: { lead: { "os-sandbox": { outsideHardLinks: "ignore" } } } });
  await pnpmLayout(t, await realpath(h.folder));
  await h.send("Run.");
  assert.equal(resultsOf(h)[0].text, "ran\n");
});

test("an environment too large to scan runs shell commands, is noted once, and the record says it was not fully scanned", { skip, timeout: 120_000 }, async (t) => {
  covers(t, "os-sandbox#scan-incomplete");
  const h = await run(t, ["echo first", "echo second"]);
  execFileSync("/bin/sh", ["-c", "mkdir many && cd many && seq 1 50001 | xargs touch"], { cwd: h.folder });
  await h.send("Run.");
  assert.deepEqual(resultsOf(h).map((result) => result.text), ["first\n", "second\n"]);
  const told = notices(h);
  assert.equal(told.length, 1);
  assert.match(told[0], /^The environment was not fully scanned/);
  for (const record of records(h)) assert.ok(record.limitations.includes("workdir_scan_incomplete"));
});

/** The run's own shell programs, on. */
const OWN_SHELL = { options: { "os-sandbox": { ownShell: true, sandboxReadScope: "environment-and-system" } } };

test("with ownShell, ps and pgrep show a process an earlier command left running, kill stops it, and another process of the user stays", { skip }, async (t) => {
  covers(t, "os-sandbox.ownShell:on", "os-sandbox#own-processes");
  const other = spawn("/bin/sleep", ["311"], { stdio: "ignore" });
  t.after(() => other.kill("SIGKILL"));
  const h = await run(t, [
    "nohup sleep 312 > /dev/null 2>&1 & echo $! > pid.txt",
    "ps aux | grep 'sleep 31' | grep -v grep; pgrep -f 'sleep 31[12]'; cat pid.txt",
    `kill ${other.pid}; echo "status=$?"; pkill -f 'sleep 311'; echo "status=$?"; python3 -c 'import os; os.kill(${other.pid}, 15)' 2>&1 | tail -1`,
    'kill $(cat pid.txt); echo "status=$?"; sleep 0.5; kill -0 $(cat pid.txt); echo "status=$?"',
    'sleep 30 & kill %1; wait; echo "job ended"; rm -rf made && mkdir made && ps -p $$ -o pid= | wc -l',
  ], OWN_SHELL);
  await h.send("Look at the processes.");
  const [, seen, refused, stopped, ended] = resultsOf(h).map(({ text }) => text);
  const pid = /^(\d+)$/m.exec(seen)[1];
  assert.match(seen, /sleep 312/);
  assert.doesNotMatch(seen, /sleep 311$/m);
  assert.equal(seen.match(new RegExp(`^${pid}$`, "gm")).length, 2, "pgrep's answer is what the shell said it started");
  assert.match(refused, new RegExp(`kill: ${other.pid} is not a process of this run; only those can be stopped here\\. If it holds a port you need, use another port\\.`));
  assert.equal(refused.match(/status=1/g).length, 2);
  assert.match(refused, /Operation not permitted/, "and no program can");
  assert.equal(other.exitCode ?? other.signalCode, null);
  assert.match(stopped, /status=0[\s\S]*status=1/);
  assert.match(ended, /job ended\n\s*1$/m);
});

test("with ownShell, nothing a command does stops a process outside the run, not even with the strongest signal", { skip }, async (t) => {
  covers(t, "os-sandbox.ownShell:on", "os-sandbox#own-processes");
  // The outside process leads a group of its own, so that naming the group reaches no other.
  const other = spawn("/bin/sleep", ["313"], { stdio: "ignore", detached: true });
  t.after(() => other.kill("SIGKILL"));
  const h = await run(t, [
    `kill -9 ${other.pid}; echo "kill=$?"; kill -9 -- -${other.pid}; echo "group=$?"; builtin kill -9 ${other.pid}; echo "builtin=$?"; /bin/kill -9 ${other.pid}; echo "system=$?"`,
    `printf 'kill -9 %s\\n' ${other.pid} > stop.sh; sh stop.sh; echo "script=$?"; killall -9 sleep; echo "killall=$?"; pkill -9 -f 'sleep 313'; echo "pkill=$?"`,
    `python3 -c 'import os; os.kill(${other.pid}, 9)'; echo "program=$?"; python3 -c 'import os; os.killpg(${other.pid}, 9)'; echo "its group=$?"`,
  ], OWN_SHELL);
  await h.send("Stop it.");
  const text = resultsOf(h).map((result) => result.text).join("\n");
  for (const way of ["kill", "group", "builtin", "system", "script", "killall", "pkill", "program", "its group"]) assert.match(text, new RegExp(`^${way}=[1-9]`, "m"), way);
  assert.equal(other.exitCode ?? other.signalCode, null);
  process.kill(other.pid, 0);
});

test("with ownShell, a process a command starts in a session of its own is stopped by that command, and a script's own kill stops what the script started", { skip }, async (t) => {
  covers(t, "os-sandbox.ownShell:on", "os-sandbox#own-processes");
  const apart = "import os, sys, time\nif os.fork(): os._exit(0)\nos.setsid()\nif os.fork(): os._exit(0)\nopen('apart.txt', 'w').write(str(os.getpid()))\ntime.sleep(20)\n";
  const h = await run(t, [
    'python3 apart.py > /dev/null 2>&1 < /dev/null; until [ -s apart.txt ]; do sleep 0.1; done; kill $(cat apart.txt); echo "apart=$?"; sleep 0.3; /bin/kill -0 $(cat apart.txt) 2> /dev/null; echo "there=$?"',
    'sh own.sh; echo "script=$?"',
  ], { ...OWN_SHELL, files: { "apart.py": apart, "own.sh": "sleep 20 &\nkill $! && ! wait $!\n" } });
  await h.send("Start and stop.");
  const [first, second] = resultsOf(h).map(({ text }) => text);
  assert.match(first, /apart=0\nthere=1/);
  assert.match(second, /script=0/);
});

test("without ownShell, ps does not run", { skip }, async (t) => {
  covers(t, "os-sandbox.ownShell:off");
  const h = await run(t, ["ps aux"], { options: { "os-sandbox": { ownShell: false } } });
  await h.send("Look.");
  assert.match(resultsOf(h)[0].text, /ps: Operation not permitted/);
});

test("an agent's own ownShell replaces the harness's", { skip }, async (t) => {
  covers(t, "os-sandbox.ownShell:per-agent");
  const h = await run(t, ["ps -p $$ -o command="], { options: { "os-sandbox": { ownShell: false } }, agentOptions: { lead: { "os-sandbox": { ownShell: true } } } });
  await h.send("Look.");
  assert.match(resultsOf(h)[0].text, /ps -p/);
});

test("with ownShell, mktemp makes its files in the run's temporary folder, and one that names its place is left as it is", { skip }, async (t) => {
  covers(t, "os-sandbox.ownShell:on", "os-sandbox#own-mktemp");
  const h = await run(t, ['mktemp; mktemp -d; mktemp -t log; mktemp ./here.XXXX; python3 -c "import tempfile; print(tempfile.gettempdir())"'], OWN_SHELL);
  await h.send("Make some.");
  const tmp = `${await realpath(h.folder)}/.littlewhale/tmp`;
  const [one, folder, log, here, python] = resultsOf(h)[0].text.trim().split("\n");
  for (const path of [one, folder, log]) assert.ok(path.startsWith(`${tmp}/`), path);
  assert.match(here, /^\.\/here\./);
  assert.equal(python, tmp);
});

for (const [host, bind] of [["127.0.0.1", "127.0.0.1"], ["localhost", "127.0.0.1"], ["[::1]", "::1"]]) {
  test(`a server an earlier command left running answers a later one at ${host}`, { skip }, async (t) => {
    covers(t, "os-sandbox.ownShell:on");
    const probe = createServer().listen(0, bind);
    await once(probe, "listening");
    const { port } = probe.address();
    await new Promise((resolve) => probe.close(resolve));
    const h = await run(t, [`nohup /usr/bin/python3 -m http.server ${port} --bind ${bind} > /dev/null 2>&1 & sleep 2`, `curl -s -o /dev/null -w '%{http_code}' 'http://${host}:${port}/'`], OWN_SHELL);
    await h.send("Serve.");
    assert.match(resultsOf(h)[1].text, /^200/);
  });
}

/** An application without a window that leaves a file beside itself when it is opened. */
async function dummyApp(folder) {
  const contents = join(folder, "Dummy.app/Contents");
  await mkdir(join(contents, "MacOS"), { recursive: true });
  await writeFile(join(contents, "MacOS/Dummy"), `#!/bin/sh\ntouch "${folder}/opened"\n`);
  await chmod(join(contents, "MacOS/Dummy"), 0o755);
  await writeFile(join(contents, "Info.plist"), '<?xml version="1.0"?><plist version="1.0"><dict><key>CFBundleExecutable</key><string>Dummy</string><key>CFBundleIdentifier</key><string>invalid.littlewhale.dummy</string><key>LSBackgroundOnly</key><true/></dict></plist>');
}

test("with ownShell, the operating system refuses a command that opens something on the user's screen", { skip }, async (t) => {
  covers(t, "os-sandbox.ownShell:on", "os-sandbox#own-screen");
  const h = await run(t, ['open ./Dummy.app; echo "status=$?"; sleep 1; ls opened'], OWN_SHELL);
  await dummyApp(await realpath(h.folder));
  await h.send("Open it.");
  assert.match(resultsOf(h)[0].text, /status=1/);
  assert.equal(existsSync(join(h.folder, "opened")), false);
});

test("with ownShell, a socket a program keeps in TMPDIR stops no later command, and one in the project still does", { skip }, async (t) => {
  covers(t, "os-sandbox.ownShell:on", "os-sandbox#host-channel");
  const serve = (path) => `cd ${path} && (python3 -c "import socket, time; s = socket.socket(socket.AF_UNIX); s.bind('own.sock'); s.listen(1); time.sleep(20)" > /dev/null 2>&1 &) ; sleep 1; ls own.sock`;
  const inTmp = await run(t, [serve("$TMPDIR"), "echo on"], OWN_SHELL);
  await inTmp.send("Serve.");
  assert.match(resultsOf(inTmp)[1].text, /^on$/m);
  const h = await run(t, ["echo never"], OWN_SHELL);
  const server = createServer().listen(join(h.folder, "s"));
  t.after(() => server.close());
  await h.send("Serve.");
  assert.match(resultsOf(h)[0].text, /this command was not run: the environment folder contains a device or IPC node/);
});
