import assert from "node:assert/strict";
import { test } from "node:test";
import { problemsOfFeature } from "../../definition/options.mjs";
import environment, { PLUGIN } from "./feature.mjs";
import { OUTSIDE } from "./rule.mjs";

test("the environment feature is a sound declaration whose choices are the rule's values", () => {
  assert.deepEqual(problemsOfFeature(environment), []);
  assert.deepEqual(environment.options[0].choices.map((choice) => choice.id), OUTSIDE);
});

test("the presets set outside: littlewhale refuses, deepseek allows reads, kilo and unsloth ask", () => {
  assert.deepEqual(environment.options[0].presets, { littlewhale: "refuse", deepseek: "allow-reads", kilo: "ask", unsloth: "ask" });
});

test("compile mounts the plugin at the root with the folder, the option, and the declarations of the agents' tools", () => {
  const families = [{ tools: [{ id: "read", paths: ["file_path"], readOnly: true }, { id: "bash", paths: ["workdir"], commands: ["command"] }] }];
  const definition = { agents: [{ tools: ["read"] }] };
  assert.deepEqual(environment.compile({ definition, options: { outside: "ask" }, paths: { environment: "/env" }, families }), {
    root: [{ id: "littlewhale-environment", name: PLUGIN, config: { folder: "/env", outside: "ask", tools: { read: { paths: ["file_path"], urls: [], commands: [], readOnly: true } } } }],
  });
});
