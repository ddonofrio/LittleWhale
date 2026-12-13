// The pull-requests family: internal pull requests, for agents that publish changes for review. `pull_request_start`
// prepares the working folder for a new change, `pull_request_create` commits it to a new branch and records it,
// and `pull_request_list` and `pull_request_read` show what is recorded, with states that follow git. The working
// folder is the environment, a git repository; the pull-requests feature's options name the upstream, the base
// branch, the branch prefix, the author, how many pull requests may be open at once, and where the engine's host
// keeps the records (settings.mjs). The family's
// plugin (plugin.mjs) runs the tools; every tool needs git.
import { pullRequestSettings } from "../../features/pull-requests/settings.mjs";
import { homeOf } from "../../features/skills/config.mjs";

/** The family's plugin's file URL, as the patch names it. */
export const PLUGIN = new URL("./plugin.mjs", import.meta.url).href;

const GIT = { binary: "git" };
const VALID = { id: "valid", on: "scripted" };
const INVALID = { id: "invalid-arguments", on: "scripted" };
const UNAVAILABLE = { id: "unavailable", on: "scripted" };
const LIVE = { id: "live", on: "live" };

export default {
  id: "pull-requests",
  title: "Pull requests",
  tools: [
    {
      // No parameters, so no invalid-arguments class; it reaches nothing outside the working folder but the
      // upstream the options name.
      id: "pull_request_start", paths: [], urls: [], commands: [], readOnly: false, needs: GIT,
      classes: [
        VALID,
        // A working folder that is not a repository.
        { id: "failure", on: "scripted" },
        UNAVAILABLE,
        // Uncommitted changes, tracked and untracked, go to a stash the result names.
        { id: "stash", on: "scripted" },
        // The base is the upstream's branch, fetched into the working folder.
        { id: "upstream", on: "scripted" },
        // A base branch that does not exist; an upstream the sandbox cannot read.
        { id: "boundary", on: "scripted" },
        LIVE,
      ],
    },
    {
      id: "pull_request_list", paths: [], urls: [], commands: [], readOnly: true, needs: GIT,
      classes: [
        VALID,
        INVALID,
        // A working folder that is not a repository.
        { id: "failure", on: "scripted" },
        UNAVAILABLE,
        // state: merged, closed, all.
        { id: "state", on: "scripted" },
        // States follow git: merged, deleted, and squash-merged branches.
        { id: "refresh", on: "scripted" },
        LIVE,
      ],
    },
    {
      id: "pull_request_read", paths: [], urls: [], commands: [], readOnly: true, needs: GIT,
      classes: [
        VALID,
        INVALID,
        // A number no pull request has.
        { id: "failure", on: "scripted" },
        UNAVAILABLE,
        // The diff is cut at 12000 characters.
        { id: "limits", on: "scripted" },
        LIVE,
      ],
    },
    {
      id: "pull_request_create", paths: [], urls: [], commands: [], readOnly: false, needs: GIT,
      classes: [
        VALID,
        INVALID,
        // A working folder that is not a repository; a delivery that fails.
        { id: "failure", on: "scripted" },
        UNAVAILABLE,
        // The branch is delivered to the upstream, whose working tree and branches stay as they were.
        { id: "upstream", on: "scripted" },
        // A second pull request gets the next number and a branch of its own.
        { id: "numbering", on: "scripted" },
        // Nothing changed from the base.
        { id: "nothing", on: "scripted" },
        // Ignored files and .littlewhale stay out; a title with shell or git syntax is only text.
        { id: "boundary", on: "scripted" },
        // A patch past the record's limit is cut in the record, and the pull request is still created.
        { id: "limits", on: "scripted" },
        LIVE,
      ],
    },
  ],
  /**
   * The row of one agent's preset that registers the pull-request tools it has, with the feature's options.
   * @param {{ definition: import("../../definition/types.mjs").Definition, tools: string[], options: Record<string, any>, paths: { environment: string, swarmMemory: string } }} input
   */
  compile({ tools, options, paths }) {
    const { upstream, baseBranch, authorName, authorEmail, maxOpen } = pullRequestSettings(options?.["pull-requests"], { home: homeOf(paths), environment: paths.environment });
    return {
      preset: [{ id: "littlewhale-pull-requests", name: PLUGIN, config: { environment: paths.environment, tools: [...tools], settings: { upstream, baseBranch, authorName, authorEmail, maxOpen } } }],
      surface: Object.fromEntries(tools.map((id) => [id, { from: id }])),
    };
  },
};
