import assert from "node:assert/strict";
import { test } from "node:test";
import feature, { NO_LAUNCHER_NOTE } from "./feature.mjs";
import { childEnvironment, isSecretName, isSecretValue, isWithheld, limitNote, limitPrelude, needsPrivateHome, parseExtra, PRIVATE_HOME, privateHomeOf, unenforcedLimits } from "./rule.mjs";

test("credential-shaped names and values are recognized, and hardening flags kept", () => {
  for (const name of ["GITHUB_TOKEN", "OPENAI_API_KEY", "AWS_PROFILE", "MY_SECRET", "db_password", "NPM_CONFIG__AUTH", "DYLD_INSERT_LIBRARIES", "SSH_AUTH_SOCK"]) assert.equal(isSecretName(name), true, name);
  for (const name of ["PATH", "HOME", "LANG", "AWS_EC2_METADATA_DISABLED", "PWD"]) assert.equal(isSecretName(name), false, name);
  assert.equal(isSecretValue("postgres://u:p@h/db"), true);
  assert.equal(isSecretValue("Server=x;Password=y"), true);
  assert.equal(isSecretValue("https://example.com/a@b"), false);
  assert.equal(isWithheld("XDG_CONFIG_HOME", "/home/u/.config"), true);
});

test("the allowlist starts from nothing, and the scrubbed parent removes credentials", () => {
  const parent = { PATH: "/usr/bin", LANG: "en_US.UTF-8", GITHUB_TOKEN: "x", DATABASE_URL: "postgres://u:p@h/db", EDITOR: "vi" };
  const allow = childEnvironment({ mode: "allowlist", parent, environment: "/w", tmp: "/w/.littlewhale/tmp", extraEnv: ["FOO=bar", "API_TOKEN=x", "not an entry"], facts: { DSH_SESSION_ID: "s" }, network: { HTTPS_PROXY: "http://127.0.0.1:1" } });
  assert.equal(allow.clear, true);
  assert.deepEqual(allow.unset, []);
  assert.equal(allow.set.HOME, "/w/.littlewhale/home");
  assert.equal(allow.set.TMPDIR, "/w/.littlewhale/tmp");
  assert.equal(allow.set.FOO, "bar");
  assert.equal(allow.set.DSH_SESSION_ID, "s");
  assert.equal(allow.set.HTTPS_PROXY, "http://127.0.0.1:1");
  assert.equal("API_TOKEN" in allow.set || "EDITOR" in allow.set || "GITHUB_TOKEN" in allow.set, false);
  const scrubbed = childEnvironment({ mode: "scrubbed-parent", parent, environment: "/w", tmp: "/t" });
  assert.equal(scrubbed.clear, false);
  assert.deepEqual(scrubbed.unset, ["DATABASE_URL", "GITHUB_TOKEN"]);
  assert.deepEqual(scrubbed.set, { TMPDIR: "/t" });
  assert.deepEqual(parseExtra("A=b=c"), { name: "A", value: "b=c" });
  assert.equal(parseExtra("=x"), null);
});

test("the node's variables reach commands under both choices, an extraEnv entry replaces one, and an author's name is no credential", () => {
  const variables = { GIT_AUTHOR_NAME: "Ada", GIT_AUTHOR_EMAIL: "ada@example.com" };
  const parent = { PATH: "/usr/bin", GIT_AUTHOR_NAME: "Server" };
  for (const mode of ["allowlist", "scrubbed-parent"]) {
    const { set } = childEnvironment({ mode, parent, environment: "/w", tmp: "/t", variables, extraEnv: ["GIT_AUTHOR_NAME=Grace"] });
    assert.deepEqual([set.GIT_AUTHOR_NAME, set.GIT_AUTHOR_EMAIL], ["Grace", "ada@example.com"], mode);
  }
  assert.equal(isSecretName("GIT_AUTHOR_EMAIL"), false);
});

test("under the allowlist HOME is a folder of its own in the engine's folder of the environment, and the scrubbed parent keeps the parent's", () => {
  assert.equal(PRIVATE_HOME, ".littlewhale/home");
  assert.equal(privateHomeOf("/w"), "/w/.littlewhale/home");
  const parent = { PATH: "/usr/bin", HOME: "/Users/someone" };
  assert.equal(childEnvironment({ mode: "allowlist", parent, environment: "/w", tmp: "/t" }).set.HOME, "/w/.littlewhale/home");
  const scrubbed = childEnvironment({ mode: "scrubbed-parent", parent, environment: "/w", tmp: "/t" });
  assert.equal("HOME" in scrubbed.set || scrubbed.unset.includes("HOME"), false);
  assert.equal(needsPrivateHome("allowlist"), true);
  assert.equal(needsPrivateHome("scrubbed-parent"), false);
});

test("the runtime folder is XDG_RUNTIME_DIR under both choices, and a parent's own never passes", () => {
  const parent = { PATH: "/usr/bin", XDG_RUNTIME_DIR: "/run/user/501" };
  const runtime = "/private/tmp/lw-run-0123456789";
  assert.equal(childEnvironment({ mode: "allowlist", parent, environment: "/w", tmp: "/t", runtime }).set.XDG_RUNTIME_DIR, runtime);
  const scrubbed = childEnvironment({ mode: "scrubbed-parent", parent, environment: "/w", tmp: "/t", runtime });
  assert.equal(scrubbed.set.XDG_RUNTIME_DIR, runtime);
  assert.equal(scrubbed.unset.includes("XDG_RUNTIME_DIR"), false);
  assert.equal(childEnvironment({ mode: "scrubbed-parent", parent, environment: "/w", tmp: "/t", runtime, extraEnv: ["XDG_RUNTIME_DIR=/elsewhere"] }).set.XDG_RUNTIME_DIR, runtime);
  assert.equal("XDG_RUNTIME_DIR" in childEnvironment({ mode: "allowlist", parent, environment: "/w", tmp: "/t" }).set, false);
  const without = childEnvironment({ mode: "scrubbed-parent", parent, environment: "/w", tmp: "/t" });
  assert.equal("XDG_RUNTIME_DIR" in without.set, false);
  assert.deepEqual(without.unset, ["XDG_RUNTIME_DIR"]);
});

test("the prelude sets each limit in bash's units, the address space on Linux only, the process count last", () => {
  const limits = { memoryLimitGb: 2, fileSizeLimitMb: 3, maxProcesses: 100, cpuSeconds: 5, openFiles: 64 };
  const linux = limitPrelude(limits, "linux");
  assert.match(linux, /lw_limit -v 2097152/);
  assert.match(linux, /lw_limit -f 3072/);
  assert.match(linux, /lw_limit -t 5[\s\S]*lw_limit -n 64[\s\S]*lw_limit -u 100/);
  assert.match(linux, /umask 077\nexec "\$@"$/);
  assert.doesNotMatch(limitPrelude(limits, "darwin"), /-v/);
  assert.deepEqual(unenforcedLimits(limits, "darwin"), ["memoryLimitGb"]);
  assert.doesNotMatch(limitPrelude({ memoryLimitGb: null, fileSizeLimitMb: null, maxProcesses: null, cpuSeconds: null, openFiles: null }), /lw_limit -/);
});

test("a stopped process is explained by the limit that stopped it", () => {
  const limits = { cpuSeconds: 2, fileSizeLimitMb: 1 };
  assert.match(limitNote({ exitCode: 152, text: "" }, limits), /more than 2 seconds of CPU time/);
  assert.match(limitNote({ exitCode: 0, text: "Filesize limit exceeded: 25" }, limits), /larger than 1 MB/);
  assert.equal(limitNote({ exitCode: 152, text: "" }, { cpuSeconds: null }), null);
});

test("compile gives each agent its choice and the run's limits, with a note when no launcher applies them", () => {
  const definition = { agents: [{ id: "lead", tools: ["bash"] }], options: {} };
  const options = { childEnvironment: "allowlist", extraEnv: [], memoryLimitGb: 8, fileSizeLimitMb: 4096, maxProcesses: 10000, cpuSeconds: 600, openFiles: 16384 };
  const out = feature.compile({ definition, options, optionsFor: () => options, paths: { environment: "/w" } });
  assert.deepEqual(out.notes, [NO_LAUNCHER_NOTE]);
  assert.equal(out.root[0].config.agents["lw-lead"].limits.cpuSeconds, 600);
  assert.deepEqual(feature.compile({ definition: { ...definition, options: { "os-sandbox": {} } }, options, optionsFor: () => options, paths: { environment: "/w" } }).notes, []);
});

test("with installs of its own, the allowlist sends global installs to its home and finds them first, and the scrubbed parent changes nothing", () => {
  const parent = { PATH: "/usr/bin" };
  const input = { parent, environment: "/w", tmp: "/t", ownInstalls: true };
  const { set } = childEnvironment({ mode: "allowlist", ...input });
  const local = "/w/.littlewhale/home/.local";
  assert.deepEqual([set.npm_config_prefix, set.PYTHONUSERBASE, set.GEM_HOME, set.PNPM_HOME], [local, local, `${local}/share/gem`, `${local}/share/pnpm`]);
  assert.ok(set.PATH.startsWith(`${local}/bin:`) && set.PATH.endsWith(":/usr/bin"), set.PATH);
  assert.equal(childEnvironment({ mode: "allowlist", ...input, extraEnv: ["GEM_HOME=/g"] }).set.GEM_HOME, "/g", "an extra variable replaces one");
  assert.equal(childEnvironment({ mode: "allowlist", ...input, ownInstalls: false }).set.PATH, "/usr/bin");
  assert.deepEqual(childEnvironment({ mode: "scrubbed-parent", ...input }).set, { TMPDIR: "/t" });
});
