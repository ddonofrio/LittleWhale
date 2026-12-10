import assert from "node:assert/strict";
import { test } from "node:test";
import { problemsOfFamily } from "../../definition/options.mjs";
import worktrees from "./family.mjs";

test("the worktrees family is a sound declaration whose tools need git", () => {
  assert.deepEqual(problemsOfFamily(worktrees), []);
  for (const tool of worktrees.tools) assert.deepEqual(tool.needs, { binary: "git" });
});

test("the worktree tools run on an isolated worktree service of their own", () => {
  const out = worktrees.compile({ tools: ["enter_worktree", "exit_worktree"] });
  assert.equal(out.preset.length, 1);
  assert.deepEqual(out.preset[0].isolate, { worktrees: true });
  assert.deepEqual(out.preset[0].config.map((row) => row.name), ["@deepseek-ai/dsh-experimental-worktree", "@deepseek-ai/dsh-experimental-tool-worktree"]);
  assert.deepEqual(out.surface, { enter_worktree: { from: "enter_worktree" }, exit_worktree: { from: "exit_worktree" } });
});
