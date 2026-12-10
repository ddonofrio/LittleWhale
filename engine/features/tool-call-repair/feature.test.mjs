import assert from "node:assert/strict";
import { test } from "node:test";
import { problemsOfFeature } from "../../definition/options.mjs";
import feature, { PLUGIN } from "./feature.mjs";

const compile = (options) => feature.compile({ definition: { providers: [], agents: [] }, options, optionsFor: () => options, routes: {} });

test("the feature is a sound declaration; compile mounts what the options need", () => {
  assert.deepEqual(problemsOfFeature(feature), []);
  const heal = compile({ repairToolNames: "fuzzy", repairArguments: "heal" });
  assert.equal(heal.root[0].name, PLUGIN);
  assert.deepEqual(heal.gateway.map((transform) => transform.id), ["tool-call-repair"]);
  const names = compile({ repairToolNames: "case", repairArguments: "fail-turn" });
  assert.equal(names.root?.length ?? 0, 0);
  assert.equal(names.gateway.length, 1);
  const none = compile({ repairToolNames: "off", repairArguments: "fail-turn" });
  assert.equal(none.root?.length ?? 0, 0);
  assert.equal(none.gateway?.length ?? 0, 0);
});
