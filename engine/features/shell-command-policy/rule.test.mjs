import assert from "node:assert/strict";
import { test } from "node:test";
import { blockedInForce, blockedNames, blockedText, containedCommands, decideBlocklist, PLAIN_RM_REFUSED, plainRmFiles, UNSLOTH_BLOCKED_COMMANDS } from "./rule.mjs";
import { inlinePython, screenCode, unsafeCodeText } from "./screen.mjs";

const BLOCKED = UNSLOTH_BLOCKED_COMMANDS;
const decide = (command, extra = {}) => decideBlocklist({ commands: [command], mode: "when-unisolated", blocked: BLOCKED, isolated: false, platform: "linux", ...extra });

test("a blocked command anywhere in a line is found, through wrappers and substitutions", () => {
  assert.deepEqual(blockedNames("ls | sudo tee x", BLOCKED), ["sudo"]);
  assert.deepEqual(blockedNames("echo $(curl x) && env wget y", BLOCKED), ["curl", "wget"]);
  assert.deepEqual(blockedNames(". ./env.sh", BLOCKED), ["."]);
  assert.deepEqual(blockedNames("ls -la .", BLOCKED), []);
  assert.deepEqual(blockedNames("/bin/r? x", BLOCKED), ["rm"]);
});

test("the refusal names the blocked commands, sorted", () => {
  assert.equal(blockedText(["wget", "curl", "curl"]), "Blocked command(s) for safety: curl, wget");
  assert.deepEqual(decide("curl https://x"), { kind: "deny", reason: "Blocked command(s) for safety: curl", names: ["curl"] });
});

test("one plain rm of named files asks; any other rm is refused with the plain-rm text", () => {
  assert.deepEqual(plainRmFiles("rm a.txt b.log"), ["a.txt", "b.log"]);
  assert.deepEqual(plainRmFiles("rm -f -- a"), ["a"]);
  for (const text of ["rm -rf x", "rm *.txt", "rm a; ls", "rm $X", "rm -i a", "rm"]) assert.equal(plainRmFiles(text), null, text);
  assert.equal(decide("rm a.txt b.log").kind, "ask");
  assert.deepEqual(decide("rm -rf x"), { kind: "deny", reason: PLAIN_RM_REFUSED, names: ["rm"] });
  assert.equal(decide("rm a && curl x").reason, "Blocked command(s) for safety: curl, rm");
});

test("under OS isolation the contained commands pass under when-unisolated, and nothing passes under always", () => {
  assert.equal(decide("curl https://x", { isolated: true }).kind, "allow");
  assert.equal(decide("sudo ls", { isolated: true }).kind, "deny");
  assert.equal(decide("curl https://x", { isolated: true, mode: "always" }).kind, "deny");
  assert.equal(decide("curl https://x", { mode: "off" }).kind, "allow");
  assert.ok(!containedCommands("darwin").includes("pkill"));
  assert.ok(containedCommands("linux").includes("pkill"));
  assert.deepEqual(blockedInForce({ mode: "off", blocked: BLOCKED, isolated: false }), []);
});

test("an empty list blocks nothing", () => {
  assert.equal(decideBlocklist({ commands: ["sudo rm -rf /"], mode: "always", blocked: [], isolated: false }).kind, "allow");
});

test("the Python of each python -c is found", () => {
  assert.deepEqual(inlinePython(`python3 -c 'import os; os.system("rm x")' && ls`), ['import os; os.system("rm x")']);
  assert.deepEqual(inlinePython(`timeout 5 /usr/bin/python -c "print(1)"`), ["print(1)"]);
  assert.deepEqual(inlinePython("python script.py"), []);
});

test("the screen finds a shell escape to a blocked command and lets a syntax error through", { skip: process.platform === "win32" }, async (t) => {
  const unsafe = await screenCode('import os\nos.system("rm -rf x")', BLOCKED);
  if (unsafe.unavailable) return t.skip(unsafe.unavailable);
  assert.deepEqual(unsafe, { reasons: ["os.system() invokes blocked command(s): rm"] });
  assert.deepEqual(await screenCode("import subprocess\nsubprocess.run(cmd, shell=True)", BLOCKED), { reasons: ["subprocess.run() called with non-literal shell command (potential shell escape)"] });
  assert.deepEqual(await screenCode("import signal\nsignal.alarm(0)", BLOCKED), { reasons: ["Manipulates alarm timer"] });
  assert.deepEqual(await screenCode('import urllib.request\nurllib.request.urlopen("http://169.254.169.254/")', BLOCKED), { reasons: ["Blocked: cloud-metadata host"] });
  assert.deepEqual(await screenCode('import os\nos.system("ls")', BLOCKED), { reasons: [] });
  assert.ok("syntaxError" in (await screenCode("def (", BLOCKED)));
  assert.equal(unsafeCodeText(["a", "b"]), "unsafe code detected (a; b). Please remove unsafe patterns from your code.");
});
