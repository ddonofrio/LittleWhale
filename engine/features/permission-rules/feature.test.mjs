import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { problemsOfFeature } from "../../definition/options.mjs";
import feature, { PLUGIN } from "./feature.mjs";
import { readIgnoreRules } from "./plugin.mjs";

test("the permission-rules feature is a sound declaration", () => {
  assert.deepEqual(problemsOfFeature(feature), []);
});

test("compile gives each agent's rules and tools by preset, the declarations, and the path options", () => {
  const families = [{ tools: [{ id: "bash", commands: ["command"] }] }];
  const definition = { agents: [{ id: "lead", tools: ["bash"] }] };
  const options = { permissionRules: [{ permission: "bash", pattern: "*", action: "ask" }], sensitivePaths: [".env"], protectedPaths: ["AGENTS.md"], ignoreFiles: [".littlewhaleignore"] };
  const out = feature.compile({ definition, options, optionsFor: () => options, paths: { environment: "/env" }, families });
  assert.equal(out.root[0].name, PLUGIN);
  assert.deepEqual(out.root[0].config, {
    folder: "/env",
    agents: { "lw-lead": { agentId: "lead", rules: [{ permission: "bash", pattern: "*", action: "ask", source: "agent" }], tools: ["bash"] } },
    rules: [{ permission: "bash", pattern: "*", action: "ask", source: "agent" }],
    tools: { bash: { paths: [], urls: [], commands: ["command"], readOnly: false } },
    sensitivePaths: [".env"],
    protectedPaths: ["AGENTS.md"],
    ignoreFiles: [".littlewhaleignore"],
  });
});

test("the ignore files at the top of the folder become rules, and a missing one gives none", async (t) => {
  const folder = await mkdtemp(join(tmpdir(), "lw-ignore-"));
  t.after(() => rm(folder, { recursive: true, force: true }));
  await writeFile(join(folder, ".littlewhaleignore"), "secrets/\n");
  const rules = readIgnoreRules(folder, [".littlewhaleignore", ".missing"]);
  assert.deepEqual(rules.map((rule) => [rule.pattern, rule.action]), [["secrets", "deny"], ["secrets/*", "deny"], ["*/secrets", "deny"], ["*/secrets/*", "deny"]]);
});
