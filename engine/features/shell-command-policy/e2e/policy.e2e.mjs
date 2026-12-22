// The shell-command-policy feature through the public API: the blocklist with and without OS isolation (the
// os-sandbox feature tells which), the plain-rm approval, the Python screen, and the commands of a line given to the
// permission rules one by one.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { call, covers, harness, say, test, toolResults } from "../../../testing/index.mjs";

const FEATURES = ["shell-command-policy"];
const skip = process.platform === "win32" && "shell commands run on POSIX";
const isolatedSkip = process.platform !== "darwin" && "OS isolation is tested on macOS";

/** A harness whose lead runs commands one by one, then answers. */
function run(t, commands, spec = {}) {
  return harness(t, { features: FEATURES, agents: [{ tools: ["bash"] }], script: [...commands.map((command) => call("bash", { description: "Run it", command })), say("Done.")], ...spec });
}

/** Each bash result, in order. */
const resultsOf = (h) => h.requests().slice(1).map((request) => toolResults(request).at(-1).text);

/** Approve every approval once. */
const approving = { client: { approvals: true }, answer: (request) => (request.kind === "approval" ? { choice: "once" } : undefined) };

test("without OS isolation, curl is refused with the blocked-command text", { skip }, async (t) => {
  covers(t, "shell-command-policy.commandBlocklist:when-unisolated", "shell-command-policy.blockedCommands:many", "shell-command-policy#blocked-unisolated");
  const h = await run(t, ["curl https://example.com"], { options: { "shell-command-policy": { commandBlocklist: "when-unisolated" } } });
  await h.send("Fetch it.");
  assert.equal(resultsOf(h)[0], "Error: Blocked command(s) for safety: curl");
});

test("under OS isolation, curl runs under when-unisolated and is refused under always", { skip: isolatedSkip }, async (t) => {
  covers(t, "shell-command-policy.commandBlocklist:when-unisolated", "shell-command-policy.commandBlocklist:always", "shell-command-policy#blocked-unisolated");
  const features = ["os-sandbox", ...FEATURES];
  const contained = await run(t, ["curl --version | head -1"], { features, options: { "os-sandbox": { sandbox: "os-required" } } });
  await contained.send("Show the version.");
  assert.match(resultsOf(contained)[0], /^curl \d/);
  const always = await run(t, ["curl --version"], { features, options: { "os-sandbox": { sandbox: "os-required" }, "shell-command-policy": { commandBlocklist: "always" } } });
  await always.send("Show the version.");
  assert.equal(resultsOf(always)[0], "Error: Blocked command(s) for safety: curl");
});

test("with the blocklist off, a listed command runs", { skip }, async (t) => {
  covers(t, "shell-command-policy.commandBlocklist:off");
  const h = await run(t, ["kill -0 $$ && echo alive"], { options: { "shell-command-policy": { commandBlocklist: "off" } } });
  await h.send("Check.");
  assert.match(resultsOf(h)[0], /alive/);
});

test("an approved plain rm runs, and rm -rf is refused with the plain-rm text", { skip }, async (t) => {
  covers(t, "shell-command-policy#plain-rm");
  const h = await run(t, ["rm a.txt b.log", "rm -rf sub"], { files: { "a.txt": "a", "b.log": "b", "sub/c.txt": "c" }, ...approving });
  await h.send("Delete them.");
  const [interaction] = h.eventsOf("interaction");
  assert.equal(interaction.reason, "bash wants to delete a.txt, b.log.");
  assert.equal(existsSync(join(h.folder, "a.txt")), false);
  assert.equal(existsSync(join(h.folder, "b.log")), false);
  assert.equal(resultsOf(h)[1], "Error: Blocked command(s) for safety: rm. Approval allows only one plain rm naming each file, e.g. rm notes.txt old.log. Recursive deletion (-r, -R, -rf, --recursive) is never allowed, nor are globs, pipes, xargs, chained commands or $ expansion.");
  assert.equal(existsSync(join(h.folder, "sub/c.txt")), true);
});

test("under uncontained, a chained and a recursive rm run without asking, the operating system keeps them in the folder, and sudo says what to do instead", { skip: isolatedSkip }, async (t) => {
  covers(t, "shell-command-policy.commandBlocklist:uncontained", "shell-command-policy#contained-rm");
  const away = await realpath(await mkdtemp(join(tmpdir(), "lw-away-")));
  t.after(() => rm(away, { recursive: true, force: true }));
  await writeFile(join(away, "keep.txt"), "keep");
  const h = await run(t, ["rm -rf build && mkdir build && echo clean > build/new.txt; rm *.log", `rm -rf ${away}/keep.txt`, "sudo ls"], {
    features: ["os-sandbox", ...FEATURES],
    files: { "build/old.txt": "old", "a.log": "a", "b.log": "b" },
    options: { "os-sandbox": { sandbox: "os-required" }, "shell-command-policy": { commandBlocklist: "uncontained" } },
    client: { approvals: true },
  });
  await h.send("Clean up.");
  assert.deepEqual(h.eventsOf("interaction"), [], "nobody was asked");
  const files = await h.files();
  assert.deepEqual([files["build/old.txt"], files["build/new.txt"], files["a.log"], files["b.log"]], [undefined, "clean\n", undefined, undefined]);
  const [, outside, sudo] = resultsOf(h);
  assert.match(outside, /keep\.txt: Operation not permitted/);
  assert.equal(existsSync(join(away, "keep.txt")), true);
  assert.equal(sudo, "Error: Nothing of this command was run: sudo needs administrator rights, which commands do not have here. Run the command without it, and install into the project folder.");
});

test("sudo anywhere in a pipeline refuses the call", { skip }, async (t) => {
  covers(t, "shell-command-policy#pipeline");
  const h = await run(t, ["ls | sudo tee out.txt", "echo $(sudo -n true) done"]);
  await h.send("Try.");
  assert.deepEqual(resultsOf(h), ["Error: Blocked command(s) for safety: sudo", "Error: Blocked command(s) for safety: sudo"]);
  assert.equal(existsSync(join(h.folder, "out.txt")), false);
});

test("one listed command is the only one refused", { skip }, async (t) => {
  covers(t, "shell-command-policy.blockedCommands:one");
  const h = await run(t, ["ls", "echo fine"], { options: { "shell-command-policy": { blockedCommands: ["ls"] } } });
  await h.send("Try.");
  assert.deepEqual(resultsOf(h), ["Error: Blocked command(s) for safety: ls", "fine\n"]);
});

test("an empty list blocks nothing, even always", { skip }, async (t) => {
  covers(t, "shell-command-policy.blockedCommands:empty");
  const h = await run(t, ["kill -0 $$ && echo alive"], { options: { "shell-command-policy": { commandBlocklist: "always", blockedCommands: [] } } });
  await h.send("Check.");
  assert.match(resultsOf(h)[0], /alive/);
});

test("an agent's own blocklist value replaces the harness's", { skip }, async (t) => {
  covers(t, "shell-command-policy.commandBlocklist:per-agent");
  const h = await run(t, ["kill -0 $$ && echo alive"], { options: { "shell-command-policy": { commandBlocklist: "always" } }, agentOptions: { lead: { "shell-command-policy": { commandBlocklist: "off" } } } });
  await h.send("Check.");
  assert.match(resultsOf(h)[0], /alive/);
});

const UNSAFE = `python3 -c 'import os; os.system("rm -f missing.txt"); print("ran")'`;

test("python3 -c code that shells out to a blocked command is refused, and a syntax error reaches the interpreter", { skip }, async (t) => {
  covers(t, "shell-command-policy.codeSafetyScreen:on", "shell-command-policy#unsafe-python");
  const h = await run(t, [UNSAFE, "python3 -c 'def ('"], { options: { "shell-command-policy": { codeSafetyScreen: true, commandBlocklist: "when-unisolated" } } });
  await h.send("Run them.");
  const [unsafe, broken] = resultsOf(h);
  assert.equal(unsafe, "Error: unsafe code detected (os.system() invokes blocked command(s): rm). Please remove unsafe patterns from your code.");
  assert.match(broken, /SyntaxError/);
});

test("with the screen off, the same code runs", { skip }, async (t) => {
  covers(t, "shell-command-policy.codeSafetyScreen:off");
  const h = await run(t, [UNSAFE], { options: { "shell-command-policy": { codeSafetyScreen: false } } });
  await h.send("Run it.");
  assert.match(resultsOf(h)[0], /ran/);
});

test("an agent's own screen value replaces the harness's", { skip }, async (t) => {
  covers(t, "shell-command-policy.codeSafetyScreen:per-agent");
  const h = await run(t, [UNSAFE], { options: { "shell-command-policy": { codeSafetyScreen: true } }, agentOptions: { lead: { "shell-command-policy": { codeSafetyScreen: false } } } });
  await h.send("Run it.");
  assert.match(resultsOf(h)[0], /ran/);
});

test("with the permission rules, each command of a line is matched: only echo allowed, echo a && touch b asks", { skip }, async (t) => {
  covers(t, "shell-command-policy#parts-to-rules");
  const h = await run(t, ["echo a && touch b", "echo a && echo b"], {
    features: ["permission-rules", ...FEATURES],
    options: { "permission-rules": { permissionRules: [{ permission: "*", pattern: "*", action: "allow" }, { permission: "bash", pattern: "*", action: "ask" }, { permission: "bash", pattern: "echo *", action: "allow" }] } },
    client: { approvals: true },
    answer: (request) => (request.kind === "approval" ? { choice: "reject" } : undefined),
  });
  await h.send("Run them.");
  const asked = h.eventsOf("interaction");
  assert.equal(asked.length, 1);
  assert.equal(asked[0].reason, "bash needs approval for echo a, touch b.");
  assert.equal(existsSync(join(h.folder, "b")), false);
  assert.equal(resultsOf(h)[1], "a\nb\n");
});
