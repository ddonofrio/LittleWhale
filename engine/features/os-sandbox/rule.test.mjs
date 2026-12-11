import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, linkSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { escalationTransform, withoutEscalation } from "./gateway.mjs";
import { launchArgv } from "./launch.mjs";
import { bwrapArgs, seatbeltProfile } from "./profile.mjs";
import { backendOf, gitAskText, hardLinkNotice, hardLinkText, hostChannelText, incompleteScanNotice, launchPlan, mutatesGit, roughCommands } from "./rule.mjs";
import { createScanner, scanEnvironment, SCAN_MAX_ENTRIES, SCAN_SECONDS } from "./scan.mjs";
import feature from "./feature.mjs";

test("each platform's backend, when its program is installed", () => {
  assert.equal(backendOf({ platform: "darwin", has: () => true }), "macos-seatbelt");
  assert.equal(backendOf({ platform: "linux", has: (name) => name === "bwrap" }), "bubblewrap");
  assert.equal(backendOf({ platform: "linux", has: () => false }), null);
  assert.equal(backendOf({ platform: "win32", has: () => true }), null);
});

test("each level's launch on a host with and without a backend", () => {
  assert.deepEqual([launchPlan({ level: "off", backend: "macos-seatbelt" }).effective, launchPlan({ level: "software", backend: "macos-seatbelt" }).effective], ["off", "software"]);
  assert.equal(launchPlan({ level: "os-required", backend: "macos-seatbelt" }).isolated, true);
  assert.equal(launchPlan({ level: "os-required", backend: null }).effective, "unavailable");
  const fallback = launchPlan({ level: "os-preferred", backend: null });
  assert.equal(fallback.fellBack, true);
  assert.equal(fallback.record.effective, "software");
  assert.equal(launchPlan({ level: "os-preferred", backend: "bubblewrap" }).record.backend, "bubblewrap");
});

test("the Seatbelt profile grants writes to the environment only, and adds the read scope, .git, and network rules", () => {
  const base = seatbeltProfile({ environment: "/w", readScope: "all", gitReadOnly: false, network: { mode: "allow" } });
  assert.match(base, /\(deny file-write\*\)/);
  assert.match(base, /\(allow file-write\* \(subpath "\/w"\)/);
  assert.doesNotMatch(base, /\/tmp/);
  assert.doesNotMatch(base, /file-read-data/);
  const strict = seatbeltProfile({ environment: "/w", readScope: "environment-and-system", gitReadOnly: true, network: { mode: "proxy", port: 4321 } });
  assert.match(strict, /\(deny file-write\* \(subpath "\/w\/\.git"\)\)/);
  assert.match(strict, /\(deny file-read-data \(subpath "\/Users"\)/);
  assert.match(strict, /\(allow file-read-data \(subpath "\/w"\)/);
  assert.match(strict, /\(allow network-outbound \(remote ip "localhost:4321"\)\)/);
  assert.match(seatbeltProfile({ environment: "/w", readScope: "all", gitReadOnly: false, network: { mode: "deny" } }), /\(deny network-outbound \(remote ip "\*:\*"\)\)\n$/);
  assert.match(seatbeltProfile({ environment: '/a"b', readScope: "all", gitReadOnly: false, network: { mode: "allow" } }), /"\/a\\"b"/);
});

test("the bubblewrap arguments bind the environment and, under the narrow scope, only system folders", () => {
  const all = bwrapArgs({ environment: "/w", readScope: "all", gitReadOnly: true, network: { mode: "deny" } });
  assert.deepEqual(all.slice(all.indexOf("--ro-bind"), all.indexOf("--ro-bind") + 3), ["--ro-bind", "/", "/"]);
  assert.ok(all.includes("--unshare-net"));
  assert.ok(all.join(" ").includes("--bind /w /w --ro-bind /w/.git /w/.git"));
  const narrow = bwrapArgs({ environment: "/w", readScope: "environment-and-system", gitReadOnly: false, network: { mode: "allow" } }, (path) => path === "/usr");
  assert.ok(narrow.includes("/usr") && !narrow.includes("/etc") && !narrow.includes("--unshare-net"));
});

test("a launch's argv: env, the runner, the prelude, then the command", () => {
  assert.deepEqual(launchArgv({ argv: ["bash", "-c", "ls"], env: null, prelude: null, runner: null }), ["bash", "-c", "ls"]);
  assert.deepEqual(
    launchArgv({ argv: ["bash", "-c", "ls"], env: { clear: true, set: { A: "1" }, unset: [] }, prelude: 'exec "$@"', runner: { program: "/usr/bin/sandbox-exec", args: ["-p", "P"] } }),
    ["/usr/bin/env", "-i", "A=1", "/usr/bin/sandbox-exec", "-p", "P", "/bin/bash", "-c", 'exec "$@"', "littlewhale-launch", "bash", "-c", "ls"],
  );
  assert.deepEqual(launchArgv({ argv: ["x"], env: { clear: false, set: {}, unset: ["T"] }, prelude: null, runner: null }), ["/usr/bin/env", "-u", "T", "x"]);
});

test("git commands that change a repository are told from those that read it", () => {
  assert.equal(mutatesGit(["git", "-c", "user.name=a", "commit", "-m", "x"]), true);
  assert.equal(mutatesGit(["git", "-C", "sub", "status"]), false);
  assert.equal(mutatesGit(["ls"]), false);
  assert.deepEqual(roughCommands("git add . && git commit"), [["git", "add", "."], ["git", "commit"]]);
  assert.match(gitAskText("git commit"), /^bash wants to change the git repository/);
  assert.match(hostChannelText("contains x"), /^this command was not run: the environment folder contains x\./);
  assert.match(hardLinkNotice({ count: 2, example: "/w/a" }), /^The environment holds 2 files hard-linked from outside it \(such as \/w\/a\)/);
  assert.match(hardLinkText({ count: 1, example: "/w/a" }), /contains 1 file hard-linked from outside it, such as \/w\/a\./);
  assert.match(incompleteScanNotice(50000, 5), /more than 50000 entries or takes longer than 5 seconds/);
});

test("the scan counts files hard-linked from outside, not those linked within, and gives up past its budget", () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "lw-scan-")));
  try {
    mkdirSync(join(root, "env/sub"), { recursive: true });
    writeFileSync(join(root, "env/sub/a.txt"), "a");
    linkSync(join(root, "env/sub/a.txt"), join(root, "env/b.txt"));
    const clean = scanEnvironment(join(root, "env"));
    assert.deepEqual({ ...clean, ms: 0 }, { channel: null, outsideLinks: { count: 0, example: null }, complete: true, entries: 3, ms: 0 });
    writeFileSync(join(root, "outside.txt"), "o");
    linkSync(join(root, "outside.txt"), join(root, "env/linked.txt"));
    assert.deepEqual(scanEnvironment(join(root, "env")).outsideLinks, { count: 1, example: join(root, "env/linked.txt") });
    const cut = scanEnvironment(join(root, "env"), { maxEntries: 1 });
    assert.equal(cut.complete, false);
    assert.equal(cut.channel, null);
    assert.match(scanEnvironment(join(root, "missing")).channel, /cannot be fully inspected/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a scanner walks the folder once per reuse window and gives the last answer in between", () => {
  let clock = 0;
  let walks = 0;
  const scanner = createScanner({ root: "/w", reuseMs: 60_000, now: () => clock, scan: () => ({ walk: ++walks }) });
  assert.deepEqual(scanner.get(), { result: { walk: 1 }, fresh: true });
  clock = 59_999;
  assert.deepEqual(scanner.get(), { result: { walk: 1 }, fresh: false });
  clock = 60_000;
  assert.deepEqual(scanner.get(), { result: { walk: 2 }, fresh: true });
});

test("a tree of fifty thousand files is cut at the budget within its time bound, and walked whole when the budget allows", { timeout: 120_000 }, (t) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "lw-scan-large-")));
  try {
    // pnpm's layout: a store outside the folder, and node_modules files hard-linked from it.
    for (let folder = 0; folder < 50; folder++) {
      mkdirSync(join(root, "store", String(folder)), { recursive: true });
      mkdirSync(join(root, "env/node_modules", String(folder)), { recursive: true });
      for (let file = 0; file < 1000; file++) {
        const stored = join(root, "store", String(folder), `${file}.js`);
        writeFileSync(stored, "");
        linkSync(stored, join(root, "env/node_modules", String(folder), `${file}.js`));
      }
    }
    const cut = scanEnvironment(join(root, "env"));
    t.diagnostic(`default budget: ${cut.entries} entries in ${Math.round(cut.ms)} ms, complete: ${cut.complete}`);
    assert.equal(cut.complete, false);
    assert.equal(cut.entries, SCAN_MAX_ENTRIES + 1);
    assert.ok(cut.ms < SCAN_SECONDS * 1000 + 500, `${cut.ms} ms`);
    const whole = scanEnvironment(join(root, "env"), { maxEntries: 100_000, seconds: 60 });
    t.diagnostic(`whole tree: ${whole.entries} entries in ${Math.round(whole.ms)} ms`);
    assert.equal(whole.complete, true);
    assert.equal(whole.outsideLinks.count, 50_000);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("the escalation transform takes the escalation parameters out of every tool, only for marked requests", () => {
  const body = { tools: [{ function: { parameters: { properties: { command: {}, sandbox_permissions: {}, justification: {} }, required: ["command", "justification"] } } }] };
  withoutEscalation(body);
  assert.deepEqual(Object.keys(body.tools[0].function.parameters.properties), ["command"]);
  assert.deepEqual(body.tools[0].function.parameters.required, ["command"]);
  assert.equal(escalationTransform.applies({ fields: { sandboxEscalation: "off" } }), true);
  assert.equal(escalationTransform.applies({ fields: {} }), false);
});

test("compile turns the platform sandbox off and gives each agent's options to the launcher", () => {
  const definition = { agents: [{ id: "lead", tools: ["bash"] }] };
  const out = feature.compile({ definition, optionsFor: () => ({ sandbox: "os-required", sandboxReadScope: "all", gitReadOnly: false, outsideHardLinks: "notice", escalation: "off" }), paths: { environment: "/w" }, families: [] });
  assert.deepEqual(out.patch, [{ id: "sandbox", disabled: true }]);
  assert.deepEqual(out.root[0].config.agents, { "lw-lead": { sandbox: "os-required", sandboxReadScope: "all", gitReadOnly: false, outsideHardLinks: "notice", escalation: "off" } });
  assert.equal(out.gateway.length, 1);
});
