import assert from "node:assert/strict";
import { test } from "node:test";
import { problemsOfFamily } from "../../definition/options.mjs";
import team, { PLUGIN } from "./family.mjs";
import { turnsOn } from "./plugin.mjs";

test("the team family is a sound declaration", () => {
  assert.deepEqual(problemsOfFamily(team), []);
});

test("the team tools go in the agent's preset, and the plugin that turns Team mode on at the root", () => {
  const out = team.compile({ tools: ["team_task_create", "team_task_list"] });
  assert.deepEqual(out.root, [{ id: "littlewhale-team-mode", name: PLUGIN }]);
  assert.deepEqual(out.preset, [{ id: "tool-agent-team", name: "@deepseek-ai/dsh-tool-agent-team" }]);
  assert.deepEqual(out.surface, { team_task_create: { from: "team_task_create" }, team_task_list: { from: "team_task_list" } });
});

test("Team mode is turned on for a new root session only, and only when it is off", () => {
  assert.equal(turnsOn({ source: "startup", origin: undefined, enabled: false }), true);
  assert.equal(turnsOn({ source: "startup", origin: undefined, enabled: true }), false);
  assert.equal(turnsOn({ source: "startup", origin: "subagent", enabled: false }), false);
  assert.equal(turnsOn({ source: "resume", origin: undefined, enabled: false }), false);
});
