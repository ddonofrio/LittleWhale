import assert from "node:assert/strict";
import { test } from "node:test";
import { problemsOfFeature } from "../../definition/options.mjs";
import feature, { PLUGIN, ROOT } from "./feature.mjs";
import { EVENTS, FORMATS } from "./rules.mjs";

const definition = { agents: [{ id: "lead", name: "Lead", models: [{ modelId: "m1" }] }, { id: "helper", name: "Helper", models: [{ modelId: "m2" }] }] };
const DENY = { event: "PreToolUse", matcher: "bash", command: "exit 2", timeoutSeconds: 5 };
const compile = (options, agentOptions = {}) =>
  feature.compile({ definition, options: { hooks: [], hookFormat: "claude-code", hookFiles: [], ...options }, optionsFor: (agent) => ({ hooks: [], ...options, ...agentOptions[agent.id] }), paths: { environment: "/env" } });

test("the lifecycle-hooks feature is a sound declaration whose events and formats are the rules'", () => {
  assert.deepEqual(problemsOfFeature(feature), []);
  assert.deepEqual(feature.options[0].fields[0].choices.map((choice) => choice.id), EVENTS);
  assert.deepEqual(feature.options[1].choices.map((choice) => choice.id), FORMATS);
});

test("with no hooks and no hook files the feature mounts nothing", () => {
  assert.deepEqual(compile({}), { notes: [] });
});

test("hooks every agent shares become one root row with the built config", () => {
  const out = compile({ hooks: [DENY] });
  assert.deepEqual(out.root, [
    {
      id: "littlewhale-lifecycle-hooks",
      name: PLUGIN,
      config: { preset: ROOT, format: "claude-code", config: { hooks: { PreToolUse: [{ matcher: "bash", hooks: [{ type: "command", command: "exit 2", timeout: 5 }] }] } }, files: [], environment: "/env", model: "m1" },
    },
  ]);
  assert.equal(out.preset, undefined);
});

test("hooks that differ by agent become a row in each preset that has hooks", () => {
  const out = compile({}, { lead: { hooks: [DENY] } });
  assert.equal(out.root, undefined);
  assert.equal(out.preset(definition.agents[0])[0].config.preset, "lw-lead");
  assert.equal(out.preset(definition.agents[0])[0].config.model, "m1");
  assert.deepEqual(out.preset(definition.agents[1]), []);
});

test("hook files alone mount the root row", () => {
  const out = compile({ hookFiles: [".claude/hooks.json"] });
  assert.deepEqual(out.root[0].config.files, [".claude/hooks.json"]);
});

test("codex notes the subagent rows it cannot run", () => {
  const out = compile({ hookFormat: "codex", hooks: [{ ...DENY, event: "SubagentStart" }] });
  assert.deepEqual(out.notes, [
    "The SubagentStart hooks of Lead do not run: the codex hook format has no SubagentStart event.",
    "The SubagentStart hooks of Helper do not run: the codex hook format has no SubagentStart event.",
  ]);
});
