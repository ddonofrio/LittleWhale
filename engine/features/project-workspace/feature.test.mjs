import assert from "node:assert/strict";
import { test } from "node:test";
import { problemsOfFeature } from "../../definition/options.mjs";
import projectWorkspace, { PLUGIN } from "./feature.mjs";

test("the project-workspace feature is a sound declaration", () => {
  assert.deepEqual(problemsOfFeature(projectWorkspace), []);
});

test("worktrees is off in every preset and may differ per agent", () => {
  const [option] = projectWorkspace.options;
  assert.equal(option.perAgent, true);
  assert.deepEqual(option.presets, { littlewhale: false, deepseek: false, kilo: false, unsloth: false });
});

test("compile mounts the plugin at the root with the folder and each agent's options by preset", () => {
  const definition = { agents: [{ id: "lead" }, { id: "coder" }] };
  const out = projectWorkspace.compile({
    definition,
    options: { worktrees: false },
    optionsFor: (agent) => ({ worktrees: agent.id === "coder" }),
    paths: { environment: "/env" },
  });
  assert.deepEqual(out, {
    root: [
      {
        id: "littlewhale-project-workspace",
        name: PLUGIN,
        config: { folder: "/env", table: { options: { worktrees: false }, agents: { "lw-lead": { worktrees: false }, "lw-coder": { worktrees: true } } } },
      },
    ],
  });
});
