import assert from "node:assert/strict";
import { test } from "node:test";
import { problemsOfFeature } from "../../definition/options.mjs";
import feature, { PLUGIN } from "./feature.mjs";
import { approvalFiles } from "./store.mjs";

test("the approval-flow feature is a sound declaration", () => {
  assert.deepEqual(problemsOfFeature(feature), []);
});

test("compile mounts the plugin with the options, each agent's rejectEndsTurn, and the approval files of the engine's home", () => {
  const definition = { agents: [{ id: "lead" }, { id: "helper" }] };
  const options = { approvalChoices: ["once", "bogus", "always"], alwaysScope: "turn", approvalParkSeconds: 300, noAnswererBehavior: "reject", rejectEndsTurn: true, rejectCancelsPending: false, subagentApprovals: "forward" };
  const out = feature.compile({ definition, options, optionsFor: (agent) => ({ ...options, rejectEndsTurn: agent.id === "lead" }), paths: { environment: "/work/env", node: "/home/nodes/n1" } });
  assert.deepEqual(out.root, [{
    id: "littlewhale-approval-flow",
    name: PLUGIN,
    config: {
      choices: ["once", "always"], alwaysScope: "turn", parkSeconds: 300, noAnswererBehavior: "reject", rejectEndsTurn: true, rejectCancelsPending: false, subagentApprovals: "forward",
      agents: { "lw-lead": { agentId: "lead", rejectEndsTurn: true }, "lw-helper": { agentId: "helper", rejectEndsTurn: false } },
      files: approvalFiles("/home", "/work/env"),
    },
  }]);
});
