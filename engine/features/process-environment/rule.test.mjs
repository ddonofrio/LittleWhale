import assert from "node:assert/strict";
import { test } from "node:test";
import feature, { NO_LAUNCHER_NOTE } from "./feature.mjs";
import { childEnvironment, isSecretName, isSecretValue, isWithheld, limitNote, limitPrelude, parseExtra, unenforcedLimits } from "./rule.mjs";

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
  assert.equal(allow.set.HOME, "/w");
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
