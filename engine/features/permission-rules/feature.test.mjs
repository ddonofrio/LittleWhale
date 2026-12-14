import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { problemsOfFeature } from "../../definition/options.mjs";
import feature, { PLUGIN } from "./feature.mjs";
import { readIgnoreRules } from "./plugin.mjs";
import { aliasRuleText } from "./rule.mjs";

test("the permission-rules feature is a sound declaration", () => {
  assert.deepEqual(problemsOfFeature(feature), []);
});

test("compile gives each agent's rules and its tools' declarations by preset, the declarations, and the path options", () => {
  const families = [{ tools: [{ id: "bash", commands: ["command"] }] }];
  const definition = { agents: [{ id: "lead", tools: ["bash"] }] };
  const options = { permissionRules: [{ permission: "bash", pattern: "*", action: "ask" }], sensitivePaths: [".env"], protectedPaths: ["AGENTS.md"], ignoreFiles: [".littlewhaleignore"] };
  const own = { bash: { paths: [], urls: [], commands: ["command"], readOnly: false }, list: { as: { tool: "bash", arguments: { command: "ls {folder}" } } } };
  const out = feature.compile({ definition, options, optionsFor: () => options, paths: { environment: "/env" }, families, declarations: () => own });
  assert.equal(out.root[0].name, PLUGIN);
  assert.deepEqual(out.root[0].config, {
    folder: "/env",
    agents: { "lw-lead": { agentId: "lead", rules: [{ permission: "bash", pattern: "*", action: "ask", source: "agent" }], tools: own } },
    rules: [{ permission: "bash", pattern: "*", action: "ask", source: "agent" }],
    tools: { bash: { paths: [], urls: [], commands: ["command"], readOnly: false } },
    sensitivePaths: [".env"],
    protectedPaths: ["AGENTS.md"],
    ignoreFiles: [".littlewhaleignore"],
  });
});

test("compile refuses an agent's rule that names a tool its declarations give as another, by that tool's own name", () => {
  const definition = { agents: [{ id: "lead", name: "Lead", tools: ["read"] }] };
  const own = { read: { paths: ["file_path"], urls: [], commands: [], readOnly: true }, open_page: { as: { tool: "read", arguments: { file_path: "pages/{title}.md" } } } };
  const options = (permissionRules) => ({ permissionRules, sensitivePaths: [], protectedPaths: [], ignoreFiles: [] });
  const compileWith = (permissionRules) => feature.compile({ definition, options: options(permissionRules), optionsFor: () => options(permissionRules), paths: { environment: "/env" }, families: [], declarations: () => own });
  assert.throws(() => compileWith([{ permission: "open_page", pattern: "*", action: "deny" }]), { message: aliasRuleText({ permission: "open_page", pattern: "*", action: "deny" }, "Lead", "open_page", "read", "read") });
  assert.doesNotThrow(() => compileWith([{ permission: "*", pattern: "*", action: "allow" }, { permission: "read", pattern: "pages/secret.md", action: "deny" }]));
});

test("the ignore files at the top of the folder become rules, and a missing one gives none", async (t) => {
  const folder = await mkdtemp(join(tmpdir(), "lw-ignore-"));
  t.after(() => rm(folder, { recursive: true, force: true }));
  await writeFile(join(folder, ".littlewhaleignore"), "secrets/\n");
  const rules = readIgnoreRules(folder, [".littlewhaleignore", ".missing"]);
  assert.deepEqual(rules.map((rule) => [rule.pattern, rule.action]), [["secrets", "deny"], ["secrets/*", "deny"], ["*/secrets", "deny"], ["*/secrets/*", "deny"]]);
});
