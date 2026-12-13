import assert from "node:assert/strict";
import { test } from "node:test";
import { problemsOfFamily } from "../../definition/options.mjs";
import { SOURCE_ROOT } from "../../features/pull-requests/settings.mjs";
import family, { PLUGIN } from "./family.mjs";
import { pullRequestTool } from "./plugin.mjs";

const PATHS = { environment: "/env", swarmMemory: "/engine/swarm-memory" };

test("the pull-requests family is a sound declaration, and every tool needs git", () => {
  assert.deepEqual(problemsOfFamily(family), []);
  assert.deepEqual(family.tools.map((tool) => [tool.id, tool.readOnly, tool.needs]), [
    ["pull_request_start", false, { binary: "git" }],
    ["pull_request_list", true, { binary: "git" }],
    ["pull_request_read", true, { binary: "git" }],
    ["pull_request_create", false, { binary: "git" }],
  ]);
});

test("the tools mount one plugin with the defaults when the feature is not part of the harness", () => {
  const out = family.compile({ definition: { options: {} }, tools: ["pull_request_start", "pull_request_create"], options: {}, paths: PATHS });
  assert.deepEqual(out.preset, [{
    id: "littlewhale-pull-requests",
    name: PLUGIN,
    config: { environment: "/env", tools: ["pull_request_start", "pull_request_create"], settings: { upstream: null, baseBranch: "", authorName: "LittleWhale", authorEmail: "agent@littlewhale.invalid", maxOpen: null } },
  }]);
  assert.deepEqual(out.surface, { pull_request_start: { from: "pull_request_start" }, pull_request_create: { from: "pull_request_create" } });
});

test("the plugin is given the feature's upstream, resolved, its base branch and author, and maxOpen", () => {
  const options = { "pull-requests": { upstream: "<source>", baseBranch: "main", authorName: "Orca", authorEmail: "orca@pod.invalid", branchPrefix: "improve/", maxOpen: 5 } };
  const { settings } = family.compile({ tools: ["pull_request_list"], options, paths: PATHS }).preset[0].config;
  assert.deepEqual(settings, { upstream: SOURCE_ROOT, baseBranch: "main", authorName: "Orca", authorEmail: "orca@pod.invalid", maxOpen: 5 });
});

test("each tool's description and parameters come from the library", () => {
  assert.match(pullRequestTool("pull_request_start").description, /^Prepares the working folder for a new change/);
  assert.deepEqual(pullRequestTool("pull_request_start").parameters, {});
  assert.deepEqual(pullRequestTool("pull_request_list").parameters.state.enum, ["open", "merged", "closed", "all"]);
  assert.deepEqual(pullRequestTool("pull_request_read").parameters.number, { type: "integer", required: true, description: "The pull request's number, as pull_request_list shows it after #." });
  assert.deepEqual(Object.keys(pullRequestTool("pull_request_create").parameters), ["title", "body"]);
});
